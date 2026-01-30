import { parseArgs } from "util";
import { readFile } from "fs/promises";
import { getDb } from "./db";
import { COMPANY } from "./company";

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
const MODEL = "gemini-2.5-flash-lite";
const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

const SYSTEM_PROMPT = `You are describing slides from presentations at ${COMPANY.name} (${COMPANY.description}).

Your goal is to write a description that captures the visual layout, design, and meaning of the slide so someone who cannot see it understands:
1. The visual hierarchy and layout (title placement, bullet structure, columns, etc.)
2. Any diagrams, charts, images, or visual elements and what they communicate
3. The overall purpose and key message of the slide
4. Any branding, colors, or design elements that convey meaning

You will be given:
- The extracted text content from the slide
- The slide image itself

Write a detailed 2-4 paragraph description that helps a text-only AI model understand this slide holistically. Focus on information that is NOT captured in the text alone - the visual structure, design choices, and implied meaning.

Avoid describing details that aren't important to understanding the slide's meaning (e.g., exact colors, font choices, or decorative elements unless they convey specific meaning).`;

interface SlideRecord {
  id: number;
  presentation_id: string;
  slide_object_id: string;
  slide_index: number;
  extracted_text: string | null;
  extracted_markdown: string | null;
  speaker_notes_text: string | null;
  image_path: string | null;
  presentation_title: string;
}

function parseCliArgs() {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      limit: { type: "string" },
      parallel: { type: "string", default: "3" },
      presentation: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      "retry-failed": { type: "boolean", default: false },
      force: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help) {
    console.log(`
Usage: bun run describe-slides [options]

Generate vision descriptions for imported Google Slides using Gemini.

Options:
  --limit N            Process only N slides
  --parallel N         Concurrent requests (default: 3)
  --presentation ID    Filter to specific presentation
  --dry-run            Show what would be processed
  --retry-failed       Reprocess only failed slides
  --force              Overwrite existing descriptions
  --help               Show this help message

Environment:
  GEMINI_API_KEY or GOOGLE_API_KEY   Required for vision model
`);
    process.exit(0);
  }

  return {
    limit: values.limit ? parseInt(values.limit) : undefined,
    parallel: parseInt(values.parallel || "3"),
    presentation: values.presentation,
    dryRun: values["dry-run"],
    retryFailed: values["retry-failed"],
    force: values.force,
  };
}

function buildQuery(args: ReturnType<typeof parseCliArgs>): { sql: string; params: (string | number)[] } {
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  conditions.push("s.image_path IS NOT NULL");

  if (args.retryFailed) {
    conditions.push("s.vision_error IS NOT NULL");
  } else if (!args.force) {
    conditions.push("s.vision_description IS NULL");
    conditions.push("s.vision_error IS NULL");
  }

  if (args.presentation) {
    conditions.push("s.presentation_id = ?");
    params.push(args.presentation);
  }

  let sql = `
    SELECT s.id, s.presentation_id, s.slide_object_id, s.slide_index,
           s.extracted_text, s.extracted_markdown, s.speaker_notes_text,
           s.image_path, p.title as presentation_title
    FROM google_slides s
    JOIN google_presentations p ON s.presentation_id = p.id
    WHERE ${conditions.join(" AND ")}
    ORDER BY p.title, s.slide_index
  `;

  if (args.limit) {
    sql += ` LIMIT ?`;
    params.push(args.limit);
  }

  return { sql, params };
}

async function describeSlide(slide: SlideRecord): Promise<string> {
  if (!GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY or GOOGLE_API_KEY environment variable not set");
  }

  if (!slide.image_path) {
    throw new Error("No image path for slide");
  }

  const imageBytes = await readFile(slide.image_path);
  const base64Image = imageBytes.toString("base64");

  let context = `Presentation: ${slide.presentation_title}\nSlide ${slide.slide_index + 1}`;

  if (slide.extracted_text) {
    context += `\n\nExtracted text:\n${slide.extracted_text}`;
  }

  if (slide.speaker_notes_text) {
    context += `\n\nSpeaker notes:\n${slide.speaker_notes_text}`;
  }

  const prompt = `${SYSTEM_PROMPT}\n\n${context}\n\nDescribe this slide:`;

  const response = await fetch(`${BASE_URL}/models/${MODEL}:generateContent?key=${GEMINI_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            { inline_data: { mime_type: "image/png", data: base64Image } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: 1024,
      },
    }),
  });

  if (response.status === 429) {
    const error = new Error("Rate limited");
    (error as any).status = 429;
    throw error;
  }

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Gemini API error: ${response.status} ${response.statusText} - ${errorBody}`);
  }

  const result = await response.json();
  const text = result.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error("No text in Gemini response");
  }

  return text.trim();
}

async function processSlide(db: ReturnType<typeof getDb>, slide: SlideRecord): Promise<boolean> {
  try {
    const description = await describeSlide(slide);

    db.prepare(`
      UPDATE google_slides
      SET vision_description = ?, vision_error = NULL, vision_model = ?, vision_generated_at = ?
      WHERE id = ?
    `).run(description, MODEL, new Date().toISOString(), slide.id);

    return true;
  } catch (error: any) {
    const errorMessage = error.message || String(error);

    db.prepare(`
      UPDATE google_slides
      SET vision_error = ?, vision_generated_at = ?
      WHERE id = ?
    `).run(errorMessage, new Date().toISOString(), slide.id);

    if (error.status === 429) {
      throw error;
    }

    return false;
  }
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function processWithConcurrency(
  db: ReturnType<typeof getDb>,
  slides: SlideRecord[],
  concurrency: number
): Promise<{ success: number; failed: number }> {
  let success = 0;
  let failed = 0;
  let processed = 0;
  let backoffMs = 1000;
  let nextIndex = 0;

  const total = slides.length;

  async function processOne(slide: SlideRecord): Promise<void> {
    while (true) {
      try {
        const ok = await processSlide(db, slide);
        if (ok) {
          success++;
        } else {
          failed++;
        }
        processed++;

        const pct = ((processed / total) * 100).toFixed(1);
        const label = `${slide.presentation_title.slice(0, 20)} #${slide.slide_index + 1}`;
        process.stdout.write(`\r[${processed}/${total}] ${pct}% - ${label.padEnd(30)}`);

        backoffMs = Math.max(1000, backoffMs / 2);
        return;
      } catch (error: any) {
        if (error.status === 429) {
          console.log(`\nRate limited, backing off ${backoffMs}ms...`);
          await sleep(backoffMs);
          backoffMs = Math.min(backoffMs * 2, 60000);
        } else {
          throw error;
        }
      }
    }
  }

  async function worker(): Promise<void> {
    while (nextIndex < slides.length) {
      const slide = slides[nextIndex++];
      await processOne(slide);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, slides.length) }, () => worker());
  await Promise.all(workers);

  console.log("");
  return { success, failed };
}

async function main() {
  const args = parseCliArgs();
  const db = getDb();

  const { sql, params } = buildQuery(args);
  const slides = db.prepare(sql).all(...params) as SlideRecord[];

  console.log(`Found ${slides.length} slides to describe`);

  if (args.dryRun) {
    console.log("\nDry run - would process:");
    for (const slide of slides.slice(0, 20)) {
      console.log(`  [${slide.presentation_title}] Slide ${slide.slide_index + 1}`);
    }
    if (slides.length > 20) {
      console.log(`  ... and ${slides.length - 20} more`);
    }
    db.close();
    return;
  }

  if (slides.length === 0) {
    console.log("Nothing to process");
    db.close();
    return;
  }

  console.log(`Processing with ${args.parallel} concurrent requests...\n`);

  const { success, failed } = await processWithConcurrency(db, slides, args.parallel);

  console.log(`\nDone! ${success} succeeded, ${failed} failed`);

  db.close();
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});

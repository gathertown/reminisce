import { parseArgs } from "util";
import { spawn } from "child_process";
import { writeFile, unlink, mkdir, appendFile, mkdtemp } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { getDb, DB_PATH } from "./db";
import { COMPANY } from "./company";
import { SUMMARY_GUIDELINES } from "./prompt";

interface Period {
  id: number;
  type: string;
  start_date: string;
  end_date: string;
  label: string;
  summary: string;
}

interface Presentation {
  id: string;
  title: string;
  created_time: string;
}

interface Slide {
  slide_index: number;
  extracted_markdown: string;
  vision_description: string;
}

const LOG_DIR = path.join(import.meta.dir, "../../data/logs");

function parseCliArgs() {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      start: { type: "string", short: "s" },
      end: { type: "string", short: "e" },
      type: { type: "string", short: "t", default: "month" },
      provider: { type: "string", short: "p", default: "claude" },
      "dry-run": { type: "boolean", default: false },
      preview: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help) {
    console.log(`
Usage: bun run align-summaries [options]

Align existing summaries with Google Slides presentations (e.g., All Hands).
Ensures that headlines from leadership presentations are reflected in the summary.

Options:
  -s, --start DATE     Start date (YYYY-MM-DD), required
  -e, --end DATE       End date (YYYY-MM-DD), defaults to end of start month
  -t, --type TYPE      Period type: month (default), quarter, week
  -p, --provider NAME  claude (default) or amp
  --preview            Show aligned summary but don't save
  --dry-run            Show what would be processed without running
  --help               Show this help message

Examples:
  bun run align-summaries --start 2021-10-01
  bun run align-summaries --start 2021-01-01 --end 2021-12-31
  bun run align-summaries --start 2021-10-01 --preview
`);
    process.exit(0);
  }

  if (!values.start) {
    console.error("Error: --start is required");
    process.exit(1);
  }

  return {
    start: values.start,
    end: values.end,
    type: values.type || "month",
    provider: (values.provider || "claude") as "claude" | "amp",
    dryRun: values["dry-run"],
    preview: values.preview,
  };
}

function getPresentationsForPeriod(db: ReturnType<typeof getDb>, startDate: string, endDate: string): Presentation[] {
  return db.prepare(`
    SELECT id, title, created_time
    FROM google_presentations
    WHERE created_time >= ? AND created_time < ?
    ORDER BY created_time
  `).all(startDate, endDate + "T23:59:59Z") as Presentation[];
}

function getSlidesForPresentation(db: ReturnType<typeof getDb>, presentationId: string): Slide[] {
  return db.prepare(`
    SELECT slide_index, extracted_markdown, vision_description
    FROM google_slides
    WHERE presentation_id = ?
    ORDER BY slide_index
  `).all(presentationId) as Slide[];
}

function buildAlignmentPrompt(period: Period, presentations: { pres: Presentation; slides: Slide[] }[]): string {
  let slidesContext = "";
  
  for (const { pres, slides } of presentations) {
    slidesContext += `\n### ${pres.title}\n`;
    slidesContext += `**Presentation ID:** \`${pres.id}\`\n`;
    slidesContext += `**Date:** ${pres.created_time?.split("T")[0] || "unknown"}\n\n`;
    
    for (const slide of slides) {
      slidesContext += `**Slide ${slide.slide_index}** (cite as: \`slides|${pres.id}|${slide.slide_index}\`):\n`;
      if (slide.extracted_markdown) {
        slidesContext += `${slide.extracted_markdown}\n`;
      }
      if (slide.vision_description) {
        slidesContext += `\n_Visual description: ${slide.vision_description}_\n`;
      }
      slidesContext += "\n";
    }
  }

  return `You are refining an existing summary for ${COMPANY.name} (${COMPANY.description}) to ensure alignment with company-wide presentations.

## Time Period
${period.label} (${period.start_date} to ${period.end_date})

## Current Summary
${period.summary}

## Presentations from this Period
${slidesContext ? `The following presentations were given during this period:\n\n${slidesContext}` : "No presentations were found for this period. Focus on aligning the summary to the format guidelines below."}

## Your Task

Review the current summary and produce an **aligned summary** following these guidelines:

${SUMMARY_GUIDELINES}

## Alignment-Specific Instructions

1. **Overview section**: If the current Overview is cluttered, unfocused, or emphasizes the wrong things compared to what presentations highlighted, **rewrite it to be crisp and focused**. You may remove content that distracts from the key narrative.

2. **Key Events section**: 
   - **Add** missing events that were highlighted in presentations
   - **Reorder** events to match ${COMPANY.name}'s priority order as reflected in presentations
   - **Do NOT remove** existing events - they may capture important context from Slack that wasn't in presentations

3. Preserve all existing [N] Slack citations. For new presentation-sourced content, add citations in format: \`[N]: slides|PRESENTATION_ID|SLIDE_INDEX\`

If the summary already aligns well with presentations, make minimal changes.

Output the complete aligned summary (Overview, Key Events, References). Do not include any preamble or explanation—just the summary.`;
}

async function runProvider(prompt: string, provider: "claude" | "amp", periodLabel: string): Promise<string> {
  const tempFile = `/tmp/align-prompt-${Date.now()}.txt`;
  await writeFile(tempFile, prompt);

  await mkdir(LOG_DIR, { recursive: true });
  const logFile = path.join(LOG_DIR, `align-${periodLabel.replace(/\s+/g, "-")}.log`);
  await writeFile(logFile, `=== Align: ${periodLabel} ===\nStarted: ${new Date().toISOString()}\n\n`);

  const cmd = provider === "amp"
    ? `cat "${tempFile}" | amp -x --dangerously-allow-all`
    : `cat "${tempFile}" | claude -p - --output-format text`;

  return new Promise((resolve, reject) => {
    const proc = spawn("bash", ["-c", cmd], {
      stdio: ["inherit", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", async (data) => {
      const text = data.toString();
      stdout += text;
      process.stdout.write(data);
      await appendFile(logFile, text);
    });

    proc.stderr.on("data", (data) => {
      stderr += data.toString();
    });

    proc.on("close", async (code) => {
      try { await unlink(tempFile); } catch {}
      
      await appendFile(logFile, `\n\n=== Completed: ${new Date().toISOString()} ===\n`);

      if (code !== 0) {
        console.error("\nProvider stderr:", stderr);
        reject(new Error(`${provider} exited with code ${code}`));
        return;
      }

      resolve(stdout.trim());
    });

    proc.on("error", reject);
  });
}

async function showDiff(oldText: string, newText: string, label: string): Promise<void> {
  const tmpDir = await mkdtemp(path.join(tmpdir(), "align-diff-"));
  const oldFile = path.join(tmpDir, "old.md");
  const newFile = path.join(tmpDir, "new.md");

  await writeFile(oldFile, oldText);
  await writeFile(newFile, newText);

  return new Promise((resolve) => {
    const proc = spawn("diff", ["-u", "--color=always", oldFile, newFile], {
      stdio: ["inherit", "pipe", "pipe"],
    });

    proc.stdout.on("data", (data) => {
      process.stdout.write(data);
    });

    proc.stderr.on("data", (data) => {
      process.stderr.write(data);
    });

    proc.on("close", async () => {
      try {
        await unlink(oldFile);
        await unlink(newFile);
        await unlink(tmpDir).catch(() => {});
      } catch {}
      resolve();
    });
  });
}

async function alignPeriod(
  db: ReturnType<typeof getDb>,
  period: Period,
  provider: "claude" | "amp",
  options: { preview: boolean }
): Promise<boolean> {
  console.log(`\n=== ${period.label} ===`);

  const presentations = getPresentationsForPeriod(db, period.start_date, period.end_date);
  
  if (presentations.length === 0) {
    console.log("  No presentations found for this period - will align to format only.");
  } else {
    console.log(`  Found ${presentations.length} presentation(s):`);
    for (const pres of presentations) {
      console.log(`    - ${pres.title}`);
    }
  }

  const presentationsWithSlides = presentations.map((pres) => ({
    pres,
    slides: getSlidesForPresentation(db, pres.id),
  }));

  const totalSlides = presentationsWithSlides.reduce((sum, p) => sum + p.slides.length, 0);
  console.log(`  Total slides: ${totalSlides}`);

  const prompt = buildAlignmentPrompt(period, presentationsWithSlides);
  
  console.log(`\n  Running ${provider} to align summary...`);
  let alignedSummary = await runProvider(prompt, provider, period.label);

  // Strip any preamble before the overview
  const overviewMatch = alignedSummary.match(/^(#+\s*(Overview|Executive Summary|1\.\s*Overview|1\.\s*Executive Summary))/im);
  if (overviewMatch && overviewMatch.index !== undefined && overviewMatch.index > 0) {
    alignedSummary = alignedSummary.slice(overviewMatch.index);
  }

  if (options.preview) {
    console.log("\n--- PREVIEW MODE: Showing diff (not saving) ---\n");
    await showDiff(period.summary, alignedSummary, period.label);
    return true;
  }

  // Update the summary in the database
  db.prepare(`UPDATE periods SET summary = ? WHERE id = ?`).run(alignedSummary, period.id);
  console.log(`\n  ✓ Updated summary for ${period.label}`);

  return true;
}

async function main() {
  const args = parseCliArgs();
  const db = getDb();

  // Get periods in the date range
  let query = `
    SELECT id, type, start_date, end_date, label, summary
    FROM periods
    WHERE type = ? AND summary IS NOT NULL
  `;
  const params: string[] = [args.type];

  if (args.start) {
    query += ` AND start_date >= ?`;
    params.push(args.start);
  }
  if (args.end) {
    query += ` AND start_date <= ?`;
    params.push(args.end);
  }

  query += ` ORDER BY start_date`;

  const periods = db.prepare(query).all(...params) as Period[];

  if (periods.length === 0) {
    console.log("No periods found matching criteria.");
    db.close();
    return;
  }

  console.log(`Found ${periods.length} period(s) to process`);

  if (args.dryRun) {
    console.log("\nDRY RUN - would process:");
    for (const period of periods) {
      const presentations = getPresentationsForPeriod(db, period.start_date, period.end_date);
      console.log(`  ${period.label}: ${presentations.length} presentation(s)`);
    }
    db.close();
    return;
  }

  let aligned = 0;
  let skipped = 0;

  for (const period of periods) {
    try {
      const didAlign = await alignPeriod(db, period, args.provider, { preview: args.preview });
      if (didAlign) {
        aligned++;
      } else {
        skipped++;
      }
    } catch (err: any) {
      console.error(`  Error: ${err.message}`);
      skipped++;
    }
  }

  db.close();

  console.log("\n--- Complete ---");
  console.log(`Aligned: ${aligned}, Skipped: ${skipped}`);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});

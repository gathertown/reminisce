import { parseArgs } from "util";
import { readFile } from "fs/promises";
import { getDb } from "./db";
import {
  extractPresentationIdFromUrl,
  extractFolderIdFromUrl,
  listPresentationsInFolder,
  fetchPresentationMetadata,
  fetchPresentationSlides,
  fetchSlideThumbnail,
  downloadAndProcessThumbnail,
  saveSlideImage,
} from "./google-slides";

function parseCliArgs() {
  const { values, positionals } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      file: { type: "string", short: "f" },
      folder: { type: "string" },
      recursive: { type: "boolean", short: "r", default: false },
      parallel: { type: "string", default: "5" },
      force: { type: "boolean", default: false },
      "skip-images": { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
    allowPositionals: true,
  });

  if (values.help) {
    console.log(`
Usage: bun run import-slides [options] <presentation-url-or-id>...

Import Google Slides presentations into the database.

Options:
  -f, --file FILE      Read presentation URLs/IDs from a file (one per line)
  --folder URL         Import all presentations from a Google Drive folder
  -r, --recursive      When using --folder, include subfolders
  --parallel N         Concurrent thumbnail downloads (default: 5)
  --force              Re-import even if already fully imported
  --skip-images        Skip downloading slide thumbnails
  --dry-run            Show what would be imported without making changes
  --help               Show this help message

Environment:
  GOOGLE_ACCESS_TOKEN   OAuth access token (required)
                        Get from: https://developers.google.com/oauthplayground/
                        Scopes: presentations.readonly, drive.metadata.readonly, drive.readonly

Examples:
  bun run import-slides https://docs.google.com/presentation/d/1abc123/edit
  bun run import-slides 1abc123 2def456 3ghi789
  bun run import-slides -f presentations.txt
  bun run import-slides --folder https://drive.google.com/drive/folders/1abc123
  bun run import-slides --folder 1abc123 --recursive
`);
    process.exit(0);
  }

  return {
    file: values.file,
    folder: values.folder,
    recursive: values.recursive,
    parallel: parseInt(values.parallel || "5"),
    force: values.force,
    skipImages: values["skip-images"],
    dryRun: values["dry-run"],
    urls: positionals,
  };
}

async function getPresentationIds(args: ReturnType<typeof parseCliArgs>): Promise<string[]> {
  const ids: string[] = [];

  for (const url of args.urls) {
    ids.push(extractPresentationIdFromUrl(url));
  }

  if (args.file) {
    const content = await readFile(args.file, "utf-8");
    const lines = content.split("\n").filter((l) => l.trim() && !l.startsWith("#"));
    for (const line of lines) {
      ids.push(extractPresentationIdFromUrl(line.trim()));
    }
  }

  if (args.folder) {
    const folderId = extractFolderIdFromUrl(args.folder);
    console.log(`Listing presentations in folder ${folderId}${args.recursive ? " (recursive)" : ""}...`);
    const files = await listPresentationsInFolder(folderId, args.recursive);
    console.log(`Found ${files.length} presentation(s) in folder`);
    for (const file of files) {
      console.log(`  - ${file.name}`);
      ids.push(file.id);
    }
  }

  return ids;
}

interface SlideWithImage {
  slide: Awaited<ReturnType<typeof fetchPresentationSlides>>[0];
  imagePath: string | null;
  imageSha256: string | null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function downloadThumbnailsInParallel(
  presentationId: string,
  slides: Awaited<ReturnType<typeof fetchPresentationSlides>>,
  concurrency: number
): Promise<SlideWithImage[]> {
  const results: SlideWithImage[] = slides.map((slide) => ({
    slide,
    imagePath: null,
    imageSha256: null,
  }));

  let nextIndex = 0;
  let completed = 0;
  let backoffMs = 1000;
  const total = slides.length;

  async function downloadOne(index: number, slide: typeof slides[0]): Promise<void> {
    while (true) {
      try {
        const thumbnail = await fetchSlideThumbnail(presentationId, slide.slide_object_id);
        const image = await downloadAndProcessThumbnail(thumbnail.contentUrl);
        const imagePath = await saveSlideImage(presentationId, slide.slide_index, image.data);

        results[index].imagePath = imagePath;
        results[index].imageSha256 = image.sha256;
        backoffMs = Math.max(1000, backoffMs / 2);
        return;
      } catch (err: any) {
        if (err.message?.includes("429") || err.status === 429) {
          console.log(`\n  Rate limited, backing off ${backoffMs}ms...`);
          await sleep(backoffMs);
          backoffMs = Math.min(backoffMs * 2, 10000);
        } else {
          console.error(`\n  Warning: Failed to download thumbnail for slide ${slide.slide_index}: ${err.message}`);
          return;
        }
      }
    }
  }

  async function worker(): Promise<void> {
    while (nextIndex < slides.length) {
      const index = nextIndex++;
      const slide = slides[index];

      await downloadOne(index, slide);

      completed++;
      process.stdout.write(`\r  Downloaded ${completed}/${total} thumbnails`);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, slides.length) }, () => worker());
  await Promise.all(workers);

  if (slides.length > 0) {
    console.log("");
  }

  return results;
}

function isFullyImported(db: ReturnType<typeof getDb>, presentationId: string): boolean {
  const pres = db.prepare(`SELECT id FROM google_presentations WHERE id = ?`).get(presentationId);
  if (!pres) return false;

  const missingThumbnails = db.prepare(`
    SELECT COUNT(*) as count FROM google_slides 
    WHERE presentation_id = ? AND image_path IS NULL
  `).get(presentationId) as { count: number };

  return missingThumbnails.count === 0;
}

async function importPresentation(
  db: ReturnType<typeof getDb>,
  presentationId: string,
  options: { skipImages: boolean; dryRun: boolean; parallel: number; force: boolean }
): Promise<{ slides: number; images: number; skipped: boolean }> {
  if (!options.force && isFullyImported(db, presentationId)) {
    const title = db.prepare(`SELECT title FROM google_presentations WHERE id = ?`).get(presentationId) as { title: string } | null;
    console.log(`\nSkipping ${title?.title || presentationId} (already imported)`);
    return { slides: 0, images: 0, skipped: true };
  }

  console.log(`\nFetching presentation ${presentationId}...`);

  const metadata = await fetchPresentationMetadata(presentationId);
  console.log(`  Title: ${metadata.title}`);
  console.log(`  Owner: ${metadata.owner_email || "unknown"}`);
  console.log(`  Modified: ${metadata.modified_time || "unknown"}`);

  if (options.dryRun) {
    const slides = await fetchPresentationSlides(presentationId);
    console.log(`  Would import ${slides.length} slides`);
    return { slides: slides.length, images: 0 };
  }

  db.prepare(`
    INSERT INTO google_presentations (id, title, owner_email, created_time, modified_time, web_view_link, page_width_pt, page_height_pt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      owner_email = excluded.owner_email,
      created_time = excluded.created_time,
      modified_time = excluded.modified_time,
      web_view_link = excluded.web_view_link,
      page_width_pt = excluded.page_width_pt,
      page_height_pt = excluded.page_height_pt,
      imported_at = CURRENT_TIMESTAMP
  `).run(
    metadata.id,
    metadata.title,
    metadata.owner_email,
    metadata.created_time,
    metadata.modified_time,
    metadata.web_view_link,
    metadata.page_width_pt,
    metadata.page_height_pt
  );

  const slides = await fetchPresentationSlides(presentationId);
  console.log(`  Found ${slides.length} slides`);

  let slidesWithImages: SlideWithImage[];

  if (!options.skipImages && slides.length > 0) {
    slidesWithImages = await downloadThumbnailsInParallel(presentationId, slides, options.parallel);
  } else {
    slidesWithImages = slides.map((slide) => ({ slide, imagePath: null, imageSha256: null }));
  }

  let imagesDownloaded = 0;

  for (const { slide, imagePath, imageSha256 } of slidesWithImages) {
    if (imagePath) imagesDownloaded++;

    db.prepare(`
      INSERT INTO google_slides (
        presentation_id, slide_object_id, slide_index,
        extracted_text, extracted_markdown, speaker_notes_text,
        thumbnail_mime_type, thumbnail_size, image_path, image_sha256
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(presentation_id, slide_object_id) DO UPDATE SET
        slide_index = excluded.slide_index,
        extracted_text = excluded.extracted_text,
        extracted_markdown = excluded.extracted_markdown,
        speaker_notes_text = excluded.speaker_notes_text,
        thumbnail_mime_type = COALESCE(excluded.thumbnail_mime_type, google_slides.thumbnail_mime_type),
        thumbnail_size = COALESCE(excluded.thumbnail_size, google_slides.thumbnail_size),
        image_path = COALESCE(excluded.image_path, google_slides.image_path),
        image_sha256 = COALESCE(excluded.image_sha256, google_slides.image_sha256)
    `).run(
      presentationId,
      slide.slide_object_id,
      slide.slide_index,
      slide.extracted_text,
      slide.extracted_markdown,
      slide.speaker_notes_text,
      imagePath ? "image/png" : null,
      imagePath ? "LARGE" : null,
      imagePath,
      imageSha256
    );
  }

  return { slides: slides.length, images: imagesDownloaded, skipped: false };
}

async function main() {
  const args = parseCliArgs();

  if (args.urls.length === 0 && !args.file && !args.folder) {
    console.error("Error: No presentation URLs or IDs provided");
    console.error("Run with --help for usage information");
    process.exit(1);
  }

  const presentationIds = await getPresentationIds(args);

  if (presentationIds.length === 0) {
    console.error("Error: No valid presentation IDs found");
    process.exit(1);
  }

  console.log(`Found ${presentationIds.length} presentation(s) to import`);

  if (args.dryRun) {
    console.log("DRY RUN - no changes will be made");
  }

  const db = getDb();

  let totalSlides = 0;
  let totalImages = 0;
  let skipped = 0;
  let failed = 0;

  for (const id of presentationIds) {
    try {
      const result = await importPresentation(db, id, {
        skipImages: args.skipImages,
        dryRun: args.dryRun,
        parallel: args.parallel,
        force: args.force,
      });
      if (result.skipped) {
        skipped++;
      } else {
        totalSlides += result.slides;
        totalImages += result.images;
      }
    } catch (err: any) {
      console.error(`\nError importing ${id}: ${err.message}`);
      failed++;
    }
  }

  db.close();

  console.log("\n--- Import Complete ---");
  console.log(`Presentations: ${presentationIds.length - failed - skipped} imported, ${skipped} skipped, ${failed} failed`);
  console.log(`Slides: ${totalSlides}`);
  if (!args.skipImages) {
    console.log(`Images: ${totalImages}`);
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});

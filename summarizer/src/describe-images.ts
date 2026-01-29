import { parseArgs } from "util";
import { getDb } from "./db";
import { describeImage, fetchSlackImage } from "./gemini";

const IMAGE_TYPES = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "heic", "heif"];

interface FileRecord {
  id: string;
  name: string;
  url_private: string;
  filetype: string;
  channel_name: string;
  message_date: string;
  thread_ts: string | null;
  channel_id: string;
}

interface ThreadMessage {
  text: string;
  user_name: string | null;
  ts: string;
}

function parseCliArgs() {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      limit: { type: "string" },
      offset: { type: "string" },
      channel: { type: "string" },
      from: { type: "string" },
      to: { type: "string" },
      parallel: { type: "string", default: "5" },
      "dry-run": { type: "boolean", default: false },
      "retry-failed": { type: "boolean", default: false },
      force: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help) {
    console.log(`
Usage: bun run describe-images [options]

Options:
  --limit N          Process only N images
  --offset N         Skip first N images
  --channel NAME     Filter to specific channel
  --from DATE        Filter by start date (YYYY-MM-DD)
  --to DATE          Filter by end date (YYYY-MM-DD)
  --parallel N       Concurrent requests (default: 5)
  --dry-run          Show what would be processed
  --retry-failed     Reprocess only failed images
  --force            Overwrite existing descriptions
  --help             Show this help message
`);
    process.exit(0);
  }

  return {
    limit: values.limit ? parseInt(values.limit) : undefined,
    offset: values.offset ? parseInt(values.offset) : 0,
    channel: values.channel,
    from: values.from,
    to: values.to,
    parallel: parseInt(values.parallel || "5"),
    dryRun: values["dry-run"],
    retryFailed: values["retry-failed"],
    force: values.force,
  };
}

function buildQuery(args: ReturnType<typeof parseCliArgs>): { sql: string; params: (string | number)[] } {
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  // Filter to image types
  conditions.push(`f.filetype IN (${IMAGE_TYPES.map(() => "?").join(", ")})`);
  params.push(...IMAGE_TYPES);

  // Must have a URL
  conditions.push("f.url_private IS NOT NULL");

  if (args.retryFailed) {
    conditions.push("f.description_error IS NOT NULL");
  } else if (!args.force) {
    conditions.push("f.description IS NULL");
    conditions.push("f.description_error IS NULL");
  }

  if (args.channel) {
    conditions.push("f.channel_id = ?");
    params.push(args.channel);
  }

  if (args.from) {
    conditions.push("m.date >= ?");
    params.push(args.from);
  }

  if (args.to) {
    conditions.push("m.date <= ?");
    params.push(args.to);
  }

  let sql = `
    SELECT f.id, f.name, f.url_private, f.filetype, f.channel_id as channel_name,
           m.date as message_date, m.thread_ts, m.channel_id as channel_id
    FROM files f
    JOIN messages m ON f.message_id = m.id
    WHERE ${conditions.join(" AND ")}
    ORDER BY m.date DESC
  `;

  if (args.limit) {
    sql += ` LIMIT ?`;
    params.push(args.limit);
  }

  if (args.offset) {
    sql += ` OFFSET ?`;
    params.push(args.offset);
  }

  return { sql, params };
}

function getThreadContext(db: ReturnType<typeof getDb>, file: FileRecord): string | undefined {
  if (!file.thread_ts) return undefined;

  const messages = db.prepare(`
    SELECT m.text, u.display_name as user_name, m.ts
    FROM messages m
    LEFT JOIN users u ON m.user_id = u.id
    WHERE m.channel_id = ? AND m.thread_ts = ?
    ORDER BY m.ts ASC
    LIMIT 20
  `).all(file.channel_id, file.thread_ts) as ThreadMessage[];

  if (messages.length === 0) return undefined;

  const formatted = messages
    .map((m) => {
      const name = m.user_name || "Unknown";
      const text = m.text?.slice(0, 500) || "[no text]";
      return `${name}: ${text}`;
    })
    .join("\n");

  return `Thread conversation:\n${formatted}`;
}

async function processImage(db: ReturnType<typeof getDb>, file: FileRecord): Promise<boolean> {
  try {
    const { data, mimeType } = await fetchSlackImage(file.url_private);
    const threadContext = getThreadContext(db, file);
    const description = await describeImage(data, mimeType, file.name, threadContext);

    db.prepare(`
      UPDATE files
      SET description = ?, description_error = NULL, description_generated_at = ?
      WHERE id = ?
    `).run(description, new Date().toISOString(), file.id);

    return true;
  } catch (error: any) {
    const errorMessage = error.message || String(error);

    db.prepare(`
      UPDATE files
      SET description_error = ?, description_generated_at = ?
      WHERE id = ?
    `).run(errorMessage, new Date().toISOString(), file.id);

    if (error.status === 429) {
      throw error; // Re-throw rate limit errors for backoff handling
    }

    return false;
  }
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function processWithConcurrency(
  db: ReturnType<typeof getDb>,
  files: FileRecord[],
  concurrency: number
): Promise<{ success: number; failed: number }> {
  let success = 0;
  let failed = 0;
  let processed = 0;
  let backoffMs = 1000;
  let nextIndex = 0;

  const total = files.length;

  async function processOne(file: FileRecord): Promise<void> {
    while (true) {
      try {
        const ok = await processImage(db, file);
        if (ok) {
          success++;
        } else {
          failed++;
        }
        processed++;

        const pct = ((processed / total) * 100).toFixed(1);
        process.stdout.write(`\r[${processed}/${total}] ${pct}% - ${file.name.slice(0, 40).padEnd(40)}`);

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
    while (nextIndex < files.length) {
      const file = files[nextIndex++];
      await processOne(file);
    }
  }

  // Start N workers that continuously pull from the queue
  const workers = Array.from({ length: Math.min(concurrency, files.length) }, () => worker());
  await Promise.all(workers);

  console.log(""); // New line after progress
  return { success, failed };
}

async function main() {
  const args = parseCliArgs();
  const db = getDb();

  // Run migrations
  try {
    db.exec("ALTER TABLE files ADD COLUMN description TEXT");
  } catch {}
  try {
    db.exec("ALTER TABLE files ADD COLUMN description_error TEXT");
  } catch {}
  try {
    db.exec("ALTER TABLE files ADD COLUMN description_generated_at TEXT");
  } catch {}

  const { sql, params } = buildQuery(args);
  const files = db.prepare(sql).all(...params) as FileRecord[];

  console.log(`Found ${files.length} images to process`);

  if (args.dryRun) {
    console.log("\nDry run - would process:");
    for (const file of files.slice(0, 20)) {
      console.log(`  [${file.message_date}] #${file.channel_name}: ${file.name}`);
    }
    if (files.length > 20) {
      console.log(`  ... and ${files.length - 20} more`);
    }
    db.close();
    return;
  }

  if (files.length === 0) {
    console.log("Nothing to process");
    db.close();
    return;
  }

  console.log(`Processing with ${args.parallel} concurrent requests...\n`);

  const { success, failed } = await processWithConcurrency(db, files, args.parallel);

  console.log(`\nDone! ${success} succeeded, ${failed} failed`);

  db.close();
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});

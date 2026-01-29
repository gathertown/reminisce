import { parseArgs } from "util";
import {
  getDb,
  initDb,
  insertPeriod,
  insertPeriodImage,
  getMessageCountForDateRange,
  getFileCountForDateRange,
  updatePeriodTitle,
  getPeriodsWithSummaryNoTitle,
} from "./db";
import {
  type PeriodType,
  getDateRange,
  formatDateISO,
  getAllWeeksInRange,
  getAllMonthsInRange,
  getAllQuartersInRange,
} from "./periods";
import { generateSummary as generateSummaryWithClaude, generateTitle as generateTitleWithClaude } from "./claude";
import { generateSummary as generateSummaryWithAmp, generateTitle as generateTitleWithAmp } from "./amp";
import { importSlackData } from "./import";
import { fetchAndCacheEmoji } from "./fetch-emoji";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    type: {
      type: "string",
      short: "t",
    },
    start: {
      type: "string",
      short: "s",
    },
    "init-db": {
      type: "boolean",
    },
    import: {
      type: "boolean",
    },
    "list-periods": {
      type: "boolean",
    },
    all: {
      type: "boolean",
      short: "a",
    },
    "dry-run": {
      type: "boolean",
    },
    preview: {
      type: "boolean",
    },
    provider: {
      type: "string",
      short: "p",
      default: "claude",
    },
    "refresh-images": {
      type: "boolean",
    },
    "fetch-emoji": {
      type: "boolean",
    },
    "generate-titles": {
      type: "boolean",
    },
    end: {
      type: "string",
      short: "e",
    },
  },
});

async function main() {
  // Initialize database if requested
  if (values["init-db"]) {
    initDb();
    return;
  }

  // Import Slack data
  if (values["import"]) {
    initDb(); // Ensure schema exists
    await importSlackData();
    return;
  }

  // List available periods
  if (values["list-periods"]) {
    const exportStart = new Date(2020, 6, 23); // Jul 23, 2020
    const exportEnd = new Date(2025, 8, 29); // Sep 29, 2025

    console.log("Available periods in export:\n");

    console.log("Weeks:", getAllWeeksInRange(exportStart, exportEnd).length);
    console.log("Months:", getAllMonthsInRange(exportStart, exportEnd).length);
    console.log(
      "Quarters:",
      getAllQuartersInRange(exportStart, exportEnd).length
    );

    console.log("\nFirst few weeks:");
    getAllWeeksInRange(exportStart, exportEnd)
      .slice(0, 5)
      .forEach((w) => console.log(`  ${w.label}`));

    // Show database stats if available
    try {
      const db = getDb();
      const msgCount = (db.prepare("SELECT COUNT(*) as c FROM messages").get() as { c: number }).c;
      const fileCount = (db.prepare("SELECT COUNT(*) as c FROM files").get() as { c: number }).c;
      db.close();

      if (msgCount > 0) {
        console.log(`\nDatabase contains ${msgCount} messages and ${fileCount} files`);
      }
    } catch {}

    return;
  }

  // Refresh images for all existing periods
  if (values["refresh-images"]) {
    await refreshAllImages(values.type as PeriodType | undefined);
    return;
  }

  // Fetch and cache custom emoji
  if (values["fetch-emoji"]) {
    await fetchAndCacheEmoji();
    return;
  }

  // Generate titles for periods that have summaries but no titles
  if (values["generate-titles"]) {
    const provider = (values.provider || "claude") as "claude" | "amp";
    await generateAllTitles(
      values.type as PeriodType | undefined,
      provider,
      values.start,
      values.end
    );
    return;
  }

  // Generate all periods of a type
  if (values.all && values.type) {
    const provider = (values.provider || "claude") as "claude" | "amp";
    await generateAllPeriods(values.type as PeriodType, values["dry-run"], provider);
    return;
  }

  // Generate single period
  if (!values.type || !values.start) {
    console.log(`Usage:
  bun run summarize --init-db                    Initialize the database
  bun run summarize --import                     Import Slack data into SQLite
  bun run summarize --list-periods               List available periods
  bun run summarize --type week --start 2020-07-23   Summarize a specific week
  bun run summarize --type month --start 2020-07-01  Summarize a specific month
  bun run summarize --type quarter --start 2020-07-01 Summarize a specific quarter
  bun run summarize --type week --all            Generate all weeks
  bun run summarize --type week --all --dry-run  Dry run (don't call Claude)
  bun run summarize --type month --start 2025-03-01 --preview  Generate but don't save
  bun run summarize --type week --start 2020-07-23 --provider amp   Use Amp instead of Claude
  bun run summarize --refresh-images             Refresh images for all periods (no LLM calls)
  bun run summarize --refresh-images --type week Refresh images for weeks only
  bun run summarize --generate-titles            Generate titles for periods missing them
  bun run summarize --generate-titles --type month  Generate titles for months only
  bun run summarize --generate-titles --start 2021-01-01 --end 2021-12-31  Filter by date range
  bun run summarize --generate-titles --provider amp  Use Amp instead of Claude for titles
`);
    return;
  }

  const provider = (values.provider || "claude") as "claude" | "amp";
  await summarizePeriod(values.type as PeriodType, values.start, values["dry-run"], values.preview, provider);
}

async function summarizePeriod(
  type: PeriodType,
  startDate: string,
  dryRun?: boolean,
  preview?: boolean,
  provider: "claude" | "amp" = "claude"
) {
  const range = getDateRange(type, startDate);
  const startISO = formatDateISO(range.start);
  const endISO = formatDateISO(range.end);

  console.log(`\nSummarizing: ${range.label}`);
  console.log(`Date range: ${startISO} to ${endISO}`);

  // Get stats from database
  const db = getDb();
  const messageCount = getMessageCountForDateRange(db, startISO, endISO);
  const fileCount = getFileCountForDateRange(db, startISO, endISO);
  db.close();

  console.log(`Found ${messageCount} messages and ${fileCount} files in database`);

  if (messageCount === 0) {
    console.log("No messages found for this period, skipping.");
    return;
  }

  if (dryRun) {
    console.log("\n--- DRY RUN ---");
    console.log(`Would generate summary for ${range.label}`);
    console.log(`Claude would query database for ${messageCount} messages`);
    return;
  }

  // Generate summary using the selected provider
  const generateSummary = provider === "amp" ? generateSummaryWithAmp : generateSummaryWithClaude;
  let summary = await generateSummary(type, range.label, startISO, endISO);

  // Strip any preamble before the overview/executive summary
  const execSummaryMatch = summary.match(/^(#+\s*(Overview|Executive Summary|1\.\s*Overview|1\.\s*Executive Summary))/im);
  if (execSummaryMatch && execSummaryMatch.index !== undefined && execSummaryMatch.index > 0) {
    summary = summary.slice(execSummaryMatch.index);
  }

  console.log("\n--- Summary Generated ---\n");
  console.log(summary);

  if (preview) {
    console.log("\n--- PREVIEW MODE: Not saving to database ---");
    return;
  }

  // Save to database
  const db2 = getDb();

  const periodId = insertPeriod(db2, {
    type,
    start_date: startISO,
    end_date: endISO,
    label: range.label,
    summary,
  });

  // Get files for this period and store as period images (preserving existing)
  const existingFileIds = new Set(
    (db2.prepare("SELECT file_id FROM period_images WHERE period_id = ?").all(periodId) as { file_id: string }[])
      .map((r) => r.file_id)
  );

  const files = db2.prepare(`
    SELECT f.id, f.url_private, f.name, f.filetype, c.name as channel, f.message_ts
    FROM files f
    JOIN messages m ON f.message_id = m.id
    JOIN channels c ON m.channel_id = c.id
    WHERE m.date >= ? AND m.date <= ?
    AND f.filetype IN ('png', 'jpg', 'jpeg', 'gif', 'webp')
  `).all(startISO, endISO) as Array<{
    id: string;
    url_private: string;
    name: string;
    filetype: string;
    channel: string;
    message_ts: string;
  }>;

  for (const file of files) {
    if (existingFileIds.has(file.id)) {
      continue; // Preserve existing image with caption
    }
    insertPeriodImage(db2, {
      period_id: periodId,
      file_id: file.id,
      slack_url: file.url_private || "",
      filename: file.name,
      filetype: file.filetype,
      channel: file.channel,
      message_ts: file.message_ts,
    });
  }

  db2.close();

  console.log(`Saved to database with period_id: ${periodId}`);
  console.log(`Stored ${files.length} image references`);
}

async function generateAllPeriods(type: PeriodType, dryRun?: boolean, provider: "claude" | "amp" = "claude") {
  const exportStart = new Date(2020, 6, 23); // Jul 23, 2020
  const exportEnd = new Date(2025, 8, 29); // Sep 29, 2025

  let periods;
  switch (type) {
    case "week":
      periods = getAllWeeksInRange(exportStart, exportEnd);
      break;
    case "month":
      periods = getAllMonthsInRange(exportStart, exportEnd);
      break;
    case "quarter":
      periods = getAllQuartersInRange(exportStart, exportEnd);
      break;
  }

  console.log(`Generating ${periods.length} ${type}s...\n`);

  for (let i = 0; i < periods.length; i++) {
    const period = periods[i];
    console.log(`\n[${i + 1}/${periods.length}] Processing ${period.label}`);

    try {
      await summarizePeriod(type, formatDateISO(period.start), dryRun, provider);
    } catch (error) {
      console.error(`Error processing ${period.label}:`, error);
      // Continue with next period
    }

    // Small delay between API calls to avoid rate limiting
    if (!dryRun && i < periods.length - 1) {
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  console.log("\nDone!");
}

async function refreshAllImages(filterType?: PeriodType) {
  const db = getDb();

  // Get all periods (with or without summaries)
  let query = "SELECT id, type, start_date, end_date, label FROM periods WHERE 1=1";
  if (filterType) {
    query += ` AND type = '${filterType}'`;
  }
  query += " ORDER BY start_date";

  const periods = db.prepare(query).all() as Array<{
    id: number;
    type: string;
    start_date: string;
    end_date: string;
    label: string;
  }>;

  console.log(`Refreshing images for ${periods.length} periods...\n`);

  let totalImages = 0;

  for (const period of periods) {
    // Get existing file IDs to preserve curated selections and captions
    const existingFileIds = new Set(
      (db.prepare("SELECT file_id FROM period_images WHERE period_id = ?").all(period.id) as { file_id: string }[])
        .map((r) => r.file_id)
    );

    // Get files for this period
    const files = db.prepare(`
      SELECT f.id, f.url_private, f.name, f.filetype, m.channel_id as channel, f.message_ts
      FROM files f
      JOIN messages m ON f.message_id = m.id
      WHERE m.date >= ? AND m.date < ?
      AND f.filetype IN ('png', 'jpg', 'jpeg', 'gif', 'webp')
    `).all(period.start_date, period.end_date) as Array<{
      id: string;
      url_private: string;
      name: string;
      filetype: string;
      channel: string;
      message_ts: string;
    }>;

    let addedCount = 0;
    for (const file of files) {
      if (existingFileIds.has(file.id)) {
        continue; // Preserve existing image
      }
      insertPeriodImage(db, {
        period_id: period.id,
        file_id: file.id,
        slack_url: file.url_private || "",
        filename: file.name,
        filetype: file.filetype,
        channel: file.channel,
        message_ts: file.message_ts,
      });
      addedCount++;
    }

    totalImages += addedCount;
    console.log(`${period.label}: +${addedCount} new (${existingFileIds.size} existing)`);
  }

  db.close();
  console.log(`\nDone! Total images: ${totalImages}`);
}

async function generateAllTitles(
  filterType?: PeriodType,
  provider: "claude" | "amp" = "claude",
  startDate?: string,
  endDate?: string
) {
  const db = getDb();
  const periods = getPeriodsWithSummaryNoTitle(db, filterType, startDate, endDate);

  if (periods.length === 0) {
    console.log("No periods found that need titles.");
    db.close();
    return;
  }

  const generateTitle = provider === "amp" ? generateTitleWithAmp : generateTitleWithClaude;
  console.log(`Generating titles for ${periods.length} periods using ${provider}...\n`);

  for (let i = 0; i < periods.length; i++) {
    const period = periods[i];
    console.log(`[${i + 1}/${periods.length}] ${period.label}`);

    try {
      const title = await generateTitle(period.label, period.summary!);
      updatePeriodTitle(db, period.id, title);
      console.log(`  → "${title}"`);
    } catch (error) {
      console.error(`  Error:`, error);
    }
  }

  db.close();
  console.log("\nDone!");
}

main().catch(console.error);

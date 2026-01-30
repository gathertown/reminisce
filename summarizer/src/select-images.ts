import { parseArgs } from "util";
import { spawn, execSync } from "child_process";
import { writeFile, unlink, mkdir, appendFile, readFile } from "fs/promises";
import path from "path";
import { getDb, insertPeriodImage, type Period } from "./db";
import { buildImageSelectionPrompt } from "./prompt";
import { COMPANY } from "./company";

const LOG_DIR = path.join(import.meta.dir, "../../data/logs");

function findThreadForPeriod(period: Period): string | null {
  try {
    // Summarization threads are titled "Analyzing {Company} Slack export {Month} {Year}"
    // e.g., "Analyzing Gather Slack export July 2022"
    const searchQuery = `Analyzing ${COMPANY.name} Slack export ${period.label}`;
    const output = execSync(`amp threads search "${searchQuery}" --limit 5 2>/dev/null`, {
      encoding: "utf-8",
      timeout: 30000,
    });

    // Parse the output to find a thread ID
    const lines = output.split("\n");
    for (const line of lines) {
      const match = line.match(/(T-[a-f0-9-]+)/);
      if (match) {
        return match[1];
      }
    }
  } catch {
    // Search failed or timed out
  }

  return null;
}

function parseCliArgs() {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      type: { type: "string" },
      from: { type: "string" },
      to: { type: "string" },
      limit: { type: "string" },
      agent: { type: "string", default: "claude" },
      "dry-run": { type: "boolean", default: false },
      "thread-id": { type: "string" },
      "set-thread": { type: "string" },
      "continue": { type: "boolean", default: false },
      instructions: { type: "string" },
      "instructions-file": { type: "string" },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help) {
    console.log(`
Usage: bun run select-images [options]

Options:
  --type TYPE        Period type: week, month, quarter (default: all)
  --from DATE        Filter by start date (YYYY-MM-DD)
  --to DATE          Filter by end date (YYYY-MM-DD)
  --limit N          Process only N periods
  --agent NAME       Agent to use: amp or claude (default: claude)
  --thread-id ID     Override thread ID for all periods
  --set-thread ID    Store thread ID for the selected period (use with --from)
  --continue            Continue from stored thread ID (default: create new session)
  --instructions TXT    Additional instructions (use quotes or --instructions-file)
  --instructions-file F Read additional instructions from file
  --dry-run             Show what would be processed
  --help                Show this help message

Examples:
  # Store a thread ID for July 2022
  bun run select-images --from 2022-07-01 --to 2022-07-01 --set-thread T-019c02eb-9174-71d3-a598-63d9784dc27d

  # Process with stored thread IDs
  bun run select-images --limit 5

  # Pass additional instructions via file
  echo "prefer photos of people" > /tmp/instructions.txt
  bun run select-images --limit 5 --instructions-file /tmp/instructions.txt
`);
    process.exit(0);
  }

  return {
    type: values.type,
    from: values.from,
    to: values.to,
    limit: values.limit ? parseInt(values.limit) : undefined,
    agent: values.agent as "amp" | "claude",
    threadId: values["thread-id"],
    setThread: values["set-thread"],
    continueThread: values["continue"],
    instructions: values.instructions,
    instructionsFile: values["instructions-file"],
    dryRun: values["dry-run"],
  };
}

function getPeriodsNeedingImages(
  db: ReturnType<typeof getDb>,
  type?: string,
  from?: string,
  to?: string,
  limit?: number
): Period[] {
  let query = "SELECT * FROM periods WHERE summary IS NOT NULL";
  const params: (string | number)[] = [];

  if (type) {
    query += " AND type = ?";
    params.push(type);
  }
  if (from) {
    query += " AND start_date >= ?";
    params.push(from);
  }
  if (to) {
    query += " AND start_date <= ?";
    params.push(to);
  }

  query += " ORDER BY start_date";

  if (limit) {
    query += " LIMIT ?";
    params.push(limit);
  }

  return db.prepare(query).all(...params) as Period[];
}

async function runAgent(
  prompt: string,
  agent: "amp" | "claude",
  periodLabel: string,
  threadId?: string
): Promise<string> {
  await mkdir(LOG_DIR, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const logFile = path.join(LOG_DIR, `select-images-${timestamp}.log`);

  const tempFile = `/tmp/select-images-prompt-${Date.now()}.txt`;
  await writeFile(tempFile, prompt);

  console.log(`  Running ${agent}...`);
  console.log(`  Log: ${logFile}`);

  return new Promise((resolve, reject) => {
    let command: string;
    if (agent === "amp") {
      if (threadId) {
        command = `cat "${tempFile}" | amp thread continue ${threadId} --dangerously-allow-all`;
      } else {
        command = `cat "${tempFile}" | amp -x --dangerously-allow-all`;
      }
    } else {
      command = `cat "${tempFile}" | claude -p - --output-format text --allowedTools "Bash(sqlite3*)"`;
    }

    const proc = spawn("bash", ["-c", command], {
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
      try {
        await unlink(tempFile);
      } catch {}

      if (code !== 0) {
        console.error(`\n${agent} stderr:`, stderr);
        reject(new Error(`${agent} exited with code ${code}`));
        return;
      }

      resolve(stdout.trim());
    });

    proc.on("error", (err) => {
      reject(err);
    });
  });
}

interface ImageSelection {
  id: string;
  caption: string;
}

function extractImageSelections(output: string): ImageSelection[] {
  // Look for a JSON array in the output
  const jsonMatch = output.match(/\[[\s\S]*?\{[\s\S]*?"id"[\s\S]*?\}[\s\S]*?\]/);
  if (!jsonMatch) {
    console.error("  Could not find JSON array in output");
    return [];
  }

  try {
    const selections = JSON.parse(jsonMatch[0]);
    if (Array.isArray(selections) && selections.every((s) => s.id && typeof s.id === "string")) {
      return selections.map((s) => ({
        id: s.id,
        caption: s.caption || null,
      }));
    }
  } catch (e) {
    console.error("  Failed to parse JSON:", e);
  }

  return [];
}

async function processOnePeriod(
  db: ReturnType<typeof getDb>,
  period: Period,
  agent: "amp" | "claude",
  threadIdOverride?: string,
  continueThread?: boolean,
  additionalInstructions?: string
): Promise<void> {
  console.log(`\nProcessing ${period.label}...`);

  // Try to find existing thread for this period (only if --continue is set)
  let threadId = threadIdOverride;
  if (!threadId && agent === "amp" && continueThread) {
    // First check if we have a stored thread_id
    if (period.thread_id) {
      console.log(`  Using stored thread: ${period.thread_id}`);
      threadId = period.thread_id;
    } else {
      // Try to search for the thread
      console.log(`  Searching for thread: "${period.label}"...`);
      threadId = findThreadForPeriod(period) || undefined;
      if (threadId) {
        console.log(`  Found thread: ${threadId}`);
      } else {
        console.log(`  No existing thread found, creating new session`);
      }
    }
  }

  const prompt = buildImageSelectionPrompt(
    period.label,
    period.start_date,
    period.end_date,
    period.summary || "",
    additionalInstructions
  );

  const output = await runAgent(prompt, agent, period.label, threadId);
  const selections = extractImageSelections(output);

  if (selections.length === 0) {
    console.log("  No image selections extracted, skipping");
    return;
  }

  console.log(`  Selected ${selections.length} images: ${selections.map((s) => s.id).join(", ")}`);

  // Get existing file IDs to avoid duplicates
  const existingFileIds = new Set(
    (db.prepare("SELECT file_id FROM period_images WHERE period_id = ?").all(period.id) as { file_id: string }[])
      .map((r) => r.file_id)
  );

  // Look up file details and insert (preserving existing images)
  let addedCount = 0;
  let updatedCount = 0;
  for (const selection of selections) {
    const file = db
      .prepare(
        "SELECT id, url_private, name, filetype, channel_id, message_ts FROM files WHERE id = ?"
      )
      .get(selection.id) as {
      id: string;
      url_private: string;
      name: string;
      filetype: string;
      channel_id: string;
      message_ts: string;
    } | null;

    if (file) {
      if (existingFileIds.has(file.id)) {
        // Update caption for existing image
        db.prepare("UPDATE period_images SET caption = ? WHERE period_id = ? AND file_id = ?")
          .run(selection.caption, period.id, file.id);
        updatedCount++;
        console.log(`    ${file.id}: updated caption`);
        continue;
      }
      insertPeriodImage(db, {
        period_id: period.id,
        file_id: file.id,
        slack_url: file.url_private,
        filename: file.name,
        filetype: file.filetype,
        channel: file.channel_id,
        message_ts: file.message_ts,
        caption: selection.caption,
      });
      addedCount++;
      console.log(`    ${file.id}: "${selection.caption?.slice(0, 60)}..."`);
    } else {
      console.log(`  Warning: file ${selection.id} not found in database`);
    }
  }

  console.log(`  Added ${addedCount} new, updated ${updatedCount} existing for ${period.label}`);
}

async function main() {
  const args = parseCliArgs();
  const db = getDb();

  // Load instructions from file if specified
  let instructions = args.instructions;
  if (args.instructionsFile) {
    try {
      instructions = (await readFile(args.instructionsFile, "utf-8")).trim();
      console.log(`Loaded instructions from ${args.instructionsFile}`);
    } catch (e: any) {
      console.error(`Failed to read instructions file: ${e.message}`);
      process.exit(1);
    }
  }

  // Run migrations
  try {
    db.exec("ALTER TABLE periods ADD COLUMN thread_id TEXT");
  } catch {}

  const periods = getPeriodsNeedingImages(db, args.type, args.from, args.to, args.limit);

  console.log(`Found ${periods.length} periods with summaries`);

  // Handle --set-thread: store thread ID for the selected period(s)
  if (args.setThread) {
    if (periods.length === 0) {
      console.log("No periods found to set thread for");
      db.close();
      return;
    }
    for (const period of periods) {
      db.prepare("UPDATE periods SET thread_id = ? WHERE id = ?").run(args.setThread, period.id);
      console.log(`Set thread ${args.setThread} for ${period.label}`);
    }
    db.close();
    return;
  }

  if (args.dryRun) {
    console.log("\nDry run - would process:");
    for (const period of periods) {
      const threadInfo = period.thread_id ? ` [thread: ${period.thread_id}]` : "";
      console.log(`  ${period.label} (${period.start_date} to ${period.end_date})${threadInfo}`);
    }
    db.close();
    return;
  }

  if (periods.length === 0) {
    console.log("Nothing to process");
    db.close();
    return;
  }

  for (const period of periods) {
    try {
      await processOnePeriod(db, period, args.agent, args.threadId, args.continueThread, instructions);
    } catch (error: any) {
      console.error(`  Error processing ${period.label}:`, error.message);
    }
  }

  console.log("\nDone!");
  db.close();
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});

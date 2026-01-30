import { parseArgs } from "util";
import { spawn } from "child_process";
import { writeFile, unlink, mkdir, appendFile } from "fs/promises";
import path from "path";
import { getDb, DB_PATH } from "./db";
import { COMPANY } from "./company";

interface Period {
  id: number;
  type: string;
  start_date: string;
  end_date: string;
  label: string;
  summary: string;
  title: string | null;
}

const LOG_DIR = path.join(import.meta.dir, "../../data/logs");

function parseCliArgs() {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      type: { type: "string", short: "t", default: "month" },
      start: { type: "string", short: "s" },
      end: { type: "string", short: "e" },
      provider: { type: "string", short: "p", default: "claude" },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help) {
    console.log(`
Usage: bun run edit-summaries [options]

Review all summaries for cohesion, consistency, and repetitiveness.
The editor can query Slack and Google Slides databases to resolve inconsistencies.

Options:
  -t, --type TYPE      Period type: month (default), quarter, week
  -s, --start DATE     Start date filter (YYYY-MM-DD)
  -e, --end DATE       End date filter (YYYY-MM-DD)
  -p, --provider NAME  claude (default) or amp
  --help               Show this help message

Examples:
  bun run edit-summaries
  bun run edit-summaries --type month --start 2021-01-01 --end 2021-12-31
  bun run edit-summaries --provider amp
`);
    process.exit(0);
  }

  return {
    type: values.type || "month",
    start: values.start,
    end: values.end,
    provider: (values.provider || "claude") as "claude" | "amp",
  };
}

function buildEditorPrompt(periods: Period[]): string {
  let summariesContext = "";
  
  for (const period of periods) {
    summariesContext += `\n${"=".repeat(60)}\n`;
    summariesContext += `## ${period.label}${period.title ? ` — "${period.title}"` : ""}\n`;
    summariesContext += `(${period.start_date} to ${period.end_date})\n`;
    summariesContext += `${"=".repeat(60)}\n\n`;
    summariesContext += period.summary;
    summariesContext += "\n\n";
  }

  return `You are an editor reviewing the chapter summaries for a coffee table book retrospective of ${COMPANY.name} (${COMPANY.description}).

## Your Role

You are reviewing ${periods.length} summaries for cohesion, consistency, and quality. Your job is to identify problems and suggest specific edits.

## Database Access

You have access to query the source data to verify facts and resolve inconsistencies:

**Database location:** ${DB_PATH}

**Key tables:**
- \`messages\` - Slack messages (columns: channel_id, user_id, ts, date, text)
- \`users\` - User profiles (columns: id, real_name, display_name)
- \`channels\` - Channel info (columns: id, name, type)
- \`google_presentations\` - Slides presentations (columns: id, title, created_time)
- \`google_slides\` - Individual slides (columns: presentation_id, slide_index, extracted_text, extracted_markdown, vision_description)

**Example queries:**
\`\`\`bash
# Search Slack for a topic
sqlite3 "${DB_PATH}" "SELECT date, text FROM messages WHERE text LIKE '%Series A%' AND date >= '2021-01-01' AND date <= '2021-03-01' LIMIT 10"

# List presentations for a month
sqlite3 "${DB_PATH}" "SELECT id, title, created_time FROM google_presentations WHERE created_time >= '2021-03-01' AND created_time < '2021-04-01'"

# Check a presentation's slides (includes AI-generated vision descriptions)
sqlite3 "${DB_PATH}" "SELECT slide_index, extracted_text, vision_description FROM google_slides WHERE presentation_id = 'abc123' ORDER BY slide_index"

# Search slide content (text or vision descriptions)
sqlite3 "${DB_PATH}" "SELECT p.title, s.slide_index, s.extracted_text, s.vision_description FROM google_slides s JOIN google_presentations p ON s.presentation_id = p.id WHERE s.extracted_text LIKE '%Series A%' OR s.vision_description LIKE '%Series A%'"
\`\`\`

The \`vision_description\` field contains AI-generated descriptions of each slide's visual layout, charts, and meaning. You can also look at the actual slide images stored at \`data/slides/{presentation_id}/{slide_index}.png\` if you need to verify visual content.

## The Summaries

${summariesContext}

## What to Look For

1. **Repetitive language across overviews**: Do multiple overviews use the same sentence structures, phrases, or openings? (e.g., always starting with "Month X was a defining month..." or always listing things in the same pattern)

2. **Contradictions between summaries**: Does one summary claim something that contradicts another? (e.g., "launched feature X" in one month, then "began building feature X" in a later month)

3. **Narrative inconsistencies**: Do the summaries tell a coherent story when read in sequence? Are there jarring transitions or missing context?

4. **Factual inconsistencies**: If something seems wrong, query the database to check the ground truth.

## Output Format

For each issue you find, provide:

1. **Issue type**: (Repetitive | Contradiction | Narrative Gap | Factual Error)
2. **Affected periods**: Which summaries have this issue
3. **Description**: What the problem is
4. **Evidence**: If you queried the database, show what you found
5. **Suggested fix**: Specific text to change

Example:
\`\`\`
### Issue 1: Repetitive Opening
**Type:** Repetitive
**Affected periods:** March 2021, April 2021, May 2021
**Description:** All three overviews begin with "[Month] was a defining month for Gather..."
**Suggested fix:** Vary the openings:
- March: "Gather's focus in March shifted to..."
- April: "The pace intensified in April as..."
- May: "By May, the team had..."
\`\`\`

Start by reading through all the summaries, then query the database as needed to verify facts. Output your findings.`;
}

async function runEditor(prompt: string, provider: "claude" | "amp"): Promise<string> {
  const tempFile = `/tmp/editor-prompt-${Date.now()}.txt`;
  await writeFile(tempFile, prompt);

  await mkdir(LOG_DIR, { recursive: true });
  const logFile = path.join(LOG_DIR, `editor-${new Date().toISOString().split("T")[0]}.log`);
  await writeFile(logFile, `=== Editor Run ===\nStarted: ${new Date().toISOString()}\n\n`);

  const cmd = provider === "amp"
    ? `cat "${tempFile}" | amp -x --dangerously-allow-all`
    : `cat "${tempFile}" | claude -p - --output-format text --allowedTools "Bash(sqlite3*)" "Read"`;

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

async function main() {
  const args = parseCliArgs();
  const db = getDb();

  let query = `
    SELECT id, type, start_date, end_date, label, summary, title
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
  db.close();

  if (periods.length === 0) {
    console.log("No periods found matching criteria.");
    return;
  }

  console.log(`Found ${periods.length} summaries to review\n`);
  console.log("Periods:");
  for (const p of periods) {
    console.log(`  - ${p.label}${p.title ? ` ("${p.title}")` : ""}`);
  }
  console.log("");

  const prompt = buildEditorPrompt(periods);
  
  console.log(`Running ${args.provider} editor...\n`);
  console.log("=".repeat(60));
  
  await runEditor(prompt, args.provider);
  
  console.log("\n" + "=".repeat(60));
  console.log("Editor review complete.");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});

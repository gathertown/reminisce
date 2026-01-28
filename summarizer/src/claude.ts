import type { PeriodType } from "./periods";
import { spawn } from "child_process";
import { appendFile, writeFile, mkdir, unlink } from "fs/promises";
import path from "path";
import { buildPrompt, buildTitlePrompt } from "./prompt";

const LOG_DIR = path.join(import.meta.dir, "../../data/logs");
const CURRENT_LOG = path.join(LOG_DIR, "claude-current.log");

export async function generateSummary(
  periodType: PeriodType,
  periodLabel: string,
  startDate: string,
  endDate: string
): Promise<string> {
  const prompt = buildPrompt(periodLabel, startDate, endDate);

  // Ensure log directory exists
  await mkdir(LOG_DIR, { recursive: true });

  // Create log file for this run
  const logFile = path.join(LOG_DIR, `claude-${startDate}-${periodType}.log`);
  await writeFile(CURRENT_LOG, `=== ${periodLabel} (${startDate} to ${endDate}) ===\nStarted: ${new Date().toISOString()}\n\n`);
  await writeFile(logFile, `=== ${periodLabel} (${startDate} to ${endDate}) ===\nStarted: ${new Date().toISOString()}\n\n`);

  console.log(`Invoking Claude Code to summarize ${periodLabel}...`);
  console.log(`Claude will query the database directly for ${startDate} to ${endDate}`);
  console.log(`Log file: ${logFile}`);
  console.log(`Tail with: tail -f ${CURRENT_LOG}\n`);

  // Write prompt to temp file
  const tempFile = `/tmp/claude-prompt-${Date.now()}.txt`;
  await Bun.write(tempFile, prompt);

  return new Promise((resolve, reject) => {
    const proc = spawn("bash", ["-c", `cat "${tempFile}" | claude -p - --output-format text --allowedTools "Bash(sqlite3*)" "Read"`], {
      stdio: ["inherit", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", async (data) => {
      const text = data.toString();
      stdout += text;
      // Stream output to console and log files
      process.stdout.write(data);
      await appendFile(CURRENT_LOG, text);
      await appendFile(logFile, text);
    });

    proc.stderr.on("data", (data) => {
      stderr += data.toString();
    });

    proc.on("close", async (code) => {
      // Clean up temp file
      try {
        await unlink(tempFile);
      } catch {}

      // Write completion to log
      const endMsg = `\n\n=== Completed: ${new Date().toISOString()} (exit code: ${code}) ===\n`;
      await appendFile(CURRENT_LOG, endMsg);
      await appendFile(logFile, endMsg);

      if (code !== 0) {
        console.error("\nClaude stderr:", stderr);
        reject(new Error(`Claude exited with code ${code}`));
        return;
      }

      resolve(stdout.trim());
    });

    proc.on("error", (err) => {
      reject(err);
    });
  });
}

export async function generateTitle(
  periodLabel: string,
  summary: string
): Promise<string> {
  const prompt = buildTitlePrompt(periodLabel, summary);

  console.log(`Generating title for ${periodLabel}...`);

  const tempFile = `/tmp/claude-title-${Date.now()}.txt`;
  await Bun.write(tempFile, prompt);

  return new Promise((resolve, reject) => {
    const proc = spawn("bash", ["-c", `cat "${tempFile}" | claude -p - --output-format text`], {
      stdio: ["inherit", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", (data) => {
      stdout += data.toString();
    });

    proc.stderr.on("data", (data) => {
      stderr += data.toString();
    });

    proc.on("close", async (code) => {
      try {
        await unlink(tempFile);
      } catch {}

      if (code !== 0) {
        console.error("Claude stderr:", stderr);
        reject(new Error(`Claude exited with code ${code}`));
        return;
      }

      resolve(stdout.trim());
    });

    proc.on("error", (err) => {
      reject(err);
    });
  });
}

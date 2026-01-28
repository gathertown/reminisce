import { spawn } from "child_process";
import { parseArgs } from "util";
import {
  getAllWeeksInRange,
  getAllMonthsInRange,
  getAllQuartersInRange,
  formatDateISO,
  type PeriodType,
} from "./periods";
import { getDb } from "./db";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    type: { type: "string", short: "t", default: "week" },
    parallel: { type: "string", default: "52" },
    provider: { type: "string", short: "p", default: "claude" },
    from: { type: "string" },
    to: { type: "string" },
    "dry-run": { type: "boolean" },
  },
});

async function main() {
  const periodType = (values.type || "week") as PeriodType;
  const parallelism = parseInt(values.parallel || "52");
  const provider = values.provider || "claude";
  const dryRun = values["dry-run"];

  const exportStart = new Date(2020, 6, 23);
  const exportEnd = new Date(2026, 1, 28); // February 28, 2026

  const filterFrom = values.from ? new Date(values.from) : null;
  const filterTo = values.to ? new Date(values.to) : null;

  let allPeriods;
  switch (periodType) {
    case "week":
      allPeriods = getAllWeeksInRange(exportStart, exportEnd);
      break;
    case "month":
      allPeriods = getAllMonthsInRange(exportStart, exportEnd);
      break;
    case "quarter":
      allPeriods = getAllQuartersInRange(exportStart, exportEnd);
      break;
  }

  if (filterFrom || filterTo) {
    allPeriods = allPeriods.filter((p) => {
      if (filterFrom && p.start < filterFrom) return false;
      if (filterTo && p.start > filterTo) return false;
      return true;
    });
  }

  // Check which periods already have summaries
  const db = getDb();
  const existing = new Set(
    (db.prepare("SELECT start_date FROM periods WHERE type = ? AND summary IS NOT NULL").all(periodType) as { start_date: string }[])
      .map((r) => r.start_date)
  );
  db.close();

  const pending = allPeriods.filter((p) => !existing.has(formatDateISO(p.start)));

  console.log(`Total ${periodType}s: ${allPeriods.length}`);
  console.log(`Already summarized: ${existing.size}`);
  console.log(`Pending: ${pending.length}`);
  console.log(`Parallelism: ${parallelism}`);
  console.log(`Provider: ${provider}`);
  console.log();

  if (pending.length === 0) {
    console.log("Nothing to do!");
    return;
  }

  if (dryRun) {
    console.log("Dry run - would process:");
    pending.slice(0, 10).forEach((p) => console.log(`  ${p.label}`));
    if (pending.length > 10) console.log(`  ... and ${pending.length - 10} more`);
    return;
  }

  // Process in batches
  let completed = 0;
  let failed = 0;

  for (let i = 0; i < pending.length; i += parallelism) {
    const batch = pending.slice(i, i + parallelism);
    console.log(`\n=== Batch ${Math.floor(i / parallelism) + 1}: Processing ${batch.length} ${periodType}s ===\n`);

    const promises = batch.map((period) => {
      const startDate = formatDateISO(period.start);
      return runSummarizer(periodType, startDate, period.label, provider);
    });

    const results = await Promise.allSettled(promises);

    for (const result of results) {
      if (result.status === "fulfilled") {
        completed++;
      } else {
        failed++;
        console.error(`Failed:`, result.reason);
      }
    }

    console.log(`\nBatch complete. Total: ${completed} done, ${failed} failed, ${pending.length - completed - failed} remaining`);
  }

  console.log(`\n=== All done! ===`);
  console.log(`Completed: ${completed}`);
  console.log(`Failed: ${failed}`);
}

function runSummarizer(type: string, startDate: string, label: string, provider: string): Promise<void> {
  return new Promise((resolve, reject) => {
    console.log(`Starting: ${label}`);

    const proc = spawn("bun", ["run", "summarize", "--type", type, "--start", startDate, "--provider", provider], {
      cwd: import.meta.dir.replace("/src", ""),
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stderr = "";

    proc.stdout.on("data", (data) => {
      // Optionally log progress
    });

    proc.stderr.on("data", (data) => {
      stderr += data.toString();
    });

    proc.on("close", (code) => {
      if (code === 0) {
        console.log(`Completed: ${label}`);
        resolve();
      } else {
        console.error(`Failed: ${label} (exit code ${code})`);
        reject(new Error(`${label} failed: ${stderr}`));
      }
    });

    proc.on("error", reject);
  });
}

main().catch(console.error);

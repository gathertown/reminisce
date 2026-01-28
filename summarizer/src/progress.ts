import { Database } from "bun:sqlite";
import { readdir } from "fs/promises";
import path from "path";
import { parseArgs } from "util";

const DB_PATH = path.join(import.meta.dir, "../../data/reminisce.db");
const SLACK_EXPORT_PATH = path.join(import.meta.dir, "../../slack_export");

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    watch: { type: "boolean", short: "w" },
    interval: { type: "string", short: "i", default: "2" },
  },
});

async function showProgress() {
  const db = new Database(DB_PATH, { readonly: true });

  // Get all folders
  const entries = await readdir(SLACK_EXPORT_PATH, { withFileTypes: true });
  const totalFolders = entries.filter((e) => e.isDirectory()).length;

  // Get counts
  const msgCount = (db.prepare("SELECT COUNT(*) as c FROM messages").get() as { c: number }).c;
  const fileCount = (db.prepare("SELECT COUNT(*) as c FROM files").get() as { c: number }).c;
  const channelsWithMsgs = (db.prepare("SELECT COUNT(DISTINCT channel_id) as c FROM messages").get() as { c: number }).c;

  // Get current channel being imported (most recent)
  const lastChannel = db.prepare("SELECT channel_id FROM messages ORDER BY id DESC LIMIT 1").get() as { channel_id: string } | null;
  const currentChannel = lastChannel?.channel_id || "N/A";

  // Progress based on distinct channels imported
  const progress = ((channelsWithMsgs / totalFolders) * 100).toFixed(1);

  // Get date range
  const dateRange = db.prepare("SELECT MIN(date) as min_date, MAX(date) as max_date FROM messages").get() as { min_date: string; max_date: string };

  db.close();

  console.log(`
╔══════════════════════════════════════════════════════════╗
║              SLACK IMPORT PROGRESS                       ║
╠══════════════════════════════════════════════════════════╣
║  Channels:   ${String(channelsWithMsgs).padStart(6)} / ${String(totalFolders).padStart(6)}  (${String(progress).padStart(5)}%)             ║
║  Messages:   ${String(msgCount.toLocaleString()).padStart(12)}                            ║
║  Files:      ${String(fileCount.toLocaleString()).padStart(12)}                            ║
║  Date range: ${dateRange.min_date || 'N/A'} to ${dateRange.max_date || 'N/A'}              ║
╠══════════════════════════════════════════════════════════╣
║  Current:    ${currentChannel.padEnd(42)} ║
╚══════════════════════════════════════════════════════════╝
`);
}

async function main() {
  if (values.watch) {
    const interval = parseInt(values.interval || "2") * 1000;
    while (true) {
      console.clear();
      await showProgress();
      await new Promise((r) => setTimeout(r, interval));
    }
  } else {
    await showProgress();
  }
}

main().catch(console.error);

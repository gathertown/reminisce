import { Database } from "bun:sqlite";
import { readdir, readFile } from "fs/promises";
import path from "path";
import { getDb, DB_PATH } from "./db";

const SLACK_EXPORT_PATH = path.join(import.meta.dir, "../../slack_export");

interface SlackUser {
  id: string;
  name: string;
  real_name?: string;
  deleted?: boolean;
  is_bot?: boolean;
  is_admin?: boolean;
  profile?: {
    display_name?: string;
    email?: string;
    image_72?: string;
    image_192?: string;
  };
}

interface SlackChannel {
  id: string;
  name: string;
  is_archived?: boolean;
  created?: number;
  creator?: string;
  topic?: { value?: string };
  purpose?: { value?: string };
}

interface SlackReaction {
  name: string;
  users: string[];
}

interface SlackMessage {
  type: string;
  subtype?: string;
  user?: string;
  ts: string;
  text?: string;
  thread_ts?: string;
  reply_count?: number;
  files?: SlackFile[];
  reactions?: SlackReaction[];
}

interface SlackFile {
  id: string;
  name?: string;
  filetype?: string;
  url_private?: string;
}

export async function importSlackData(options: { publicOnly?: boolean } = {}) {
  const { publicOnly = false } = options;

  console.log("Importing Slack data into SQLite...");
  console.log("Database:", DB_PATH);
  console.log("Slack export:", SLACK_EXPORT_PATH);
  if (publicOnly) {
    console.log("Mode: PUBLIC ONLY (skipping DMs, MPIMs, and private channels)");
  }

  const db = getDb();

  // Import users
  console.log("\nImporting users...");
  await importUsers(db);

  // Import channels (and optionally private channels)
  console.log("Importing channels...");
  const publicChannelNames = await importChannels(db, publicOnly);

  if (!publicOnly) {
    // Import DMs
    console.log("Importing DMs...");
    await importDMs(db);

    // Import group DMs (MPIMs)
    console.log("Importing group DMs...");
    await importMPIMs(db);
  } else {
    console.log("Skipping DMs (public-only mode)");
    console.log("Skipping group DMs (public-only mode)");
  }

  // Import messages from channel folders
  console.log("Importing messages...");
  await importMessages(db, publicOnly ? publicChannelNames : null);

  // Show stats
  const userCount = (db.prepare("SELECT COUNT(*) as c FROM users").get() as { c: number }).c;
  const channelCount = (db.prepare("SELECT COUNT(*) as c FROM channels").get() as { c: number }).c;
  const messageCount = (db.prepare("SELECT COUNT(*) as c FROM messages").get() as { c: number }).c;
  const fileCount = (db.prepare("SELECT COUNT(*) as c FROM files").get() as { c: number }).c;
  const reactionCount = (db.prepare("SELECT COUNT(*) as c FROM reactions").get() as { c: number }).c;

  console.log("\n--- Import Complete ---");
  console.log(`Users: ${userCount}`);
  console.log(`Channels: ${channelCount}`);
  console.log(`Messages: ${messageCount}`);
  console.log(`Files: ${fileCount}`);
  console.log(`Reactions: ${reactionCount}`);

  db.close();
}

async function importUsers(db: Database) {
  const usersPath = path.join(SLACK_EXPORT_PATH, "users.json");
  const content = await readFile(usersPath, "utf-8");
  const users: SlackUser[] = JSON.parse(content);

  const stmt = db.prepare(`
    INSERT OR REPLACE INTO users (id, name, real_name, display_name, email, image_url, is_bot, is_admin, deleted)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const user of users) {
    stmt.run(
      user.id,
      user.name,
      user.real_name || null,
      user.profile?.display_name || null,
      user.profile?.email || null,
      user.profile?.image_72 || user.profile?.image_192 || null,
      user.is_bot ? 1 : 0,
      user.is_admin ? 1 : 0,
      user.deleted ? 1 : 0
    );
  }

  console.log(`  Imported ${users.length} users`);
}

async function importChannels(db: Database, publicOnly: boolean): Promise<Set<string>> {
  const channelsPath = path.join(SLACK_EXPORT_PATH, "channels.json");
  const content = await readFile(channelsPath, "utf-8");
  const channels: SlackChannel[] = JSON.parse(content);

  const stmt = db.prepare(`
    INSERT OR REPLACE INTO channels (id, name, type, is_archived, created, creator, topic, purpose)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const publicChannelNames = new Set<string>();

  for (const channel of channels) {
    stmt.run(
      channel.id,
      channel.name,
      "channel",
      channel.is_archived ? 1 : 0,
      channel.created || null,
      channel.creator || null,
      channel.topic?.value || null,
      channel.purpose?.value || null
    );
    publicChannelNames.add(channel.name);
  }

  console.log(`  Imported ${channels.length} channels`);

  // Also import groups (private channels) unless publicOnly
  if (!publicOnly) {
    try {
      const groupsPath = path.join(SLACK_EXPORT_PATH, "groups.json");
      const groupsContent = await readFile(groupsPath, "utf-8");
      const groups: SlackChannel[] = JSON.parse(groupsContent);

      for (const group of groups) {
        stmt.run(
          group.id,
          group.name,
          "group",
          group.is_archived ? 1 : 0,
          group.created || null,
          group.creator || null,
          group.topic?.value || null,
          group.purpose?.value || null
        );
      }

      console.log(`  Imported ${groups.length} private channels`);
    } catch {
      console.log("  No groups.json found");
    }
  } else {
    console.log("  Skipping private channels (public-only mode)");
  }

  return publicChannelNames;
}

async function importDMs(db: Database) {
  const dmsPath = path.join(SLACK_EXPORT_PATH, "dms.json");
  const content = await readFile(dmsPath, "utf-8");
  const dms: { id: string; members: string[] }[] = JSON.parse(content);

  const stmt = db.prepare(`
    INSERT OR REPLACE INTO channels (id, name, type, is_archived)
    VALUES (?, ?, ?, ?)
  `);

  for (const dm of dms) {
    stmt.run(dm.id, `DM: ${dm.members.join(", ")}`, "dm", 0);
  }

  console.log(`  Imported ${dms.length} DMs`);
}

async function importMPIMs(db: Database) {
  const mpimsPath = path.join(SLACK_EXPORT_PATH, "mpims.json");
  const content = await readFile(mpimsPath, "utf-8");
  const mpims: SlackChannel[] = JSON.parse(content);

  const stmt = db.prepare(`
    INSERT OR REPLACE INTO channels (id, name, type, is_archived, created, creator, topic, purpose)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const mpim of mpims) {
    stmt.run(
      mpim.id,
      mpim.name,
      "mpim",
      mpim.is_archived ? 1 : 0,
      mpim.created || null,
      mpim.creator || null,
      mpim.topic?.value || null,
      mpim.purpose?.value || null
    );
  }

  console.log(`  Imported ${mpims.length} group DMs`);
}

async function importMessages(db: Database, publicChannelNames: Set<string> | null) {
  const entries = await readdir(SLACK_EXPORT_PATH, { withFileTypes: true });
  let folders = entries.filter((e) => e.isDirectory()).map((e) => e.name);

  // If publicChannelNames is provided, only import messages from those channels
  if (publicChannelNames) {
    const originalCount = folders.length;
    folders = folders.filter((f) => publicChannelNames.has(f));
    console.log(`  Filtering to ${folders.length} public channels (skipped ${originalCount - folders.length} private folders)`);
  }

  const msgStmt = db.prepare(`
    INSERT OR IGNORE INTO messages (channel_id, user_id, ts, date, text, thread_ts, reply_count, has_files)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const fileStmt = db.prepare(`
    INSERT OR REPLACE INTO files (id, message_id, channel_id, message_ts, name, filetype, url_private)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const reactionStmt = db.prepare(`
    INSERT OR IGNORE INTO reactions (message_id, emoji, user_id)
    VALUES (?, ?, ?)
  `);

  const getMessageId = db.prepare(`SELECT id FROM messages WHERE channel_id = ? AND ts = ?`);

  let totalMessages = 0;
  let totalFiles = 0;
  let totalReactions = 0;

  for (const folder of folders) {
    const folderPath = path.join(SLACK_EXPORT_PATH, folder);
    const files = await readdir(folderPath);
    const jsonFiles = files.filter((f) => f.endsWith(".json"));

    for (const jsonFile of jsonFiles) {
      // Extract date from filename (YYYY-MM-DD.json)
      const date = jsonFile.replace(".json", "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;

      const filePath = path.join(folderPath, jsonFile);
      try {
        const content = await readFile(filePath, "utf-8");
        const messages: SlackMessage[] = JSON.parse(content);

        for (const msg of messages) {
          if (msg.type !== "message") continue;

          msgStmt.run(
            folder,
            msg.user || null,
            msg.ts,
            date,
            msg.text || null,
            msg.thread_ts || null,
            msg.reply_count || 0,
            msg.files && msg.files.length > 0 ? 1 : 0
          );
          totalMessages++;

          // Get message ID for files and reactions
          const msgRow = getMessageId.get(folder, msg.ts) as { id: number } | null;
          const messageId = msgRow?.id || null;

          // Import files
          if (msg.files && msg.files.length > 0 && messageId) {
            for (const file of msg.files) {
              if (file.id) {
                fileStmt.run(
                  file.id,
                  messageId,
                  folder,
                  msg.ts,
                  file.name || null,
                  file.filetype || null,
                  file.url_private || null
                );
                totalFiles++;
              }
            }
          }

          // Import reactions
          if (msg.reactions && msg.reactions.length > 0 && messageId) {
            for (const reaction of msg.reactions) {
              for (const userId of reaction.users) {
                reactionStmt.run(messageId, reaction.name, userId);
                totalReactions++;
              }
            }
          }
        }
      } catch (e) {
        // Skip invalid JSON files
      }
    }
  }

  console.log(`  Imported ${totalMessages} messages`);
  console.log(`  Imported ${totalFiles} files`);
  console.log(`  Imported ${totalReactions} reactions`);
}

// Run if called directly
if (import.meta.main) {
  const args = process.argv.slice(2);
  const publicOnly = args.includes("--public-only");

  if (args.includes("--help") || args.includes("-h")) {
    console.log("Usage: bun run import.ts [options]");
    console.log("");
    console.log("Options:");
    console.log("  --public-only  Skip importing DMs, MPIMs, and private channels");
    console.log("  --help, -h     Show this help message");
    process.exit(0);
  }

  importSlackData({ publicOnly }).catch(console.error);
}

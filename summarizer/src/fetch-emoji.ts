import { getDb } from "./db";

const SLACK_TOKEN = process.env.SLACK_TOKEN;

interface EmojiListResponse {
  ok: boolean;
  emoji: Record<string, string>;
  error?: string;
}

export async function fetchAndCacheEmoji() {
  if (!SLACK_TOKEN) {
    console.error("SLACK_TOKEN environment variable not set");
    process.exit(1);
  }

  console.log("Fetching custom emoji from Slack...");

  const response = await fetch("https://slack.com/api/emoji.list", {
    headers: {
      Authorization: `Bearer ${SLACK_TOKEN}`,
    },
  });

  const data: EmojiListResponse = await response.json();

  if (!data.ok) {
    console.error("Slack API error:", data.error);
    process.exit(1);
  }

  const emoji = data.emoji;
  const emojiCount = Object.keys(emoji).length;
  console.log(`Found ${emojiCount} custom emoji`);

  const db = getDb();

  // Clear existing emoji
  db.exec("DELETE FROM emoji");

  const stmt = db.prepare(`
    INSERT INTO emoji (name, url, is_alias, alias_for)
    VALUES (?, ?, ?, ?)
  `);

  let regularCount = 0;
  let aliasCount = 0;

  for (const [name, url] of Object.entries(emoji)) {
    if (url.startsWith("alias:")) {
      // This is an alias to another emoji
      const aliasFor = url.replace("alias:", "");
      stmt.run(name, "", 1, aliasFor);
      aliasCount++;
    } else {
      stmt.run(name, url, 0, null);
      regularCount++;
    }
  }

  // Resolve aliases
  const aliases = db.prepare("SELECT name, alias_for FROM emoji WHERE is_alias = 1").all() as Array<{
    name: string;
    alias_for: string;
  }>;

  const updateStmt = db.prepare("UPDATE emoji SET url = ? WHERE name = ?");

  for (const alias of aliases) {
    // Look up the URL for the aliased emoji
    const target = db.prepare("SELECT url FROM emoji WHERE name = ? AND is_alias = 0").get(alias.alias_for) as { url: string } | null;
    if (target?.url) {
      updateStmt.run(target.url, alias.name);
    }
  }

  db.close();

  console.log(`Cached ${regularCount} emoji and ${aliasCount} aliases`);
}

// Run if called directly
if (import.meta.main) {
  fetchAndCacheEmoji().catch(console.error);
}

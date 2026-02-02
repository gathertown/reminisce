import { Hono } from "hono";
import { cors } from "hono/cors";
import { serveStatic } from "hono/bun";
import { Database } from "bun:sqlite";
import path from "path";

const app = new Hono();

// Enable CORS for development
app.use("/*", cors());

// Serve static files from the client build
app.use("/*", serveStatic({ root: "../client/dist" }));

const DB_PATH = path.join(import.meta.dir, "../../data/reminisce.db");

function getDb() {
  return new Database(DB_PATH, { readonly: true });
}

interface Period {
  id: number;
  type: string;
  start_date: string;
  end_date: string;
  label: string;
  summary: string | null;
  created_at: string;
}

interface ImageRecord {
  id: number;
  period_id: number;
  slack_url: string;
  filename: string | null;
  filetype: string | null;
  channel: string | null;
  message_ts: string | null;
}

// Get all periods of a type
app.get("/api/periods", (c) => {
  const type = c.req.query("type") || "week";
  const db = getDb();

  const periods = db
    .prepare(
      `SELECT id, type, start_date, end_date, label,
              CASE WHEN summary IS NOT NULL THEN 1 ELSE 0 END as has_summary,
              created_at
       FROM periods
       WHERE type = ?
       ORDER BY start_date ASC`
    )
    .all(type) as (Period & { has_summary: number })[];

  db.close();

  return c.json(periods);
});

// Get single period with full summary and images
app.get("/api/periods/:id", (c) => {
  const id = parseInt(c.req.param("id"));
  const db = getDb();

  const period = db
    .prepare("SELECT * FROM periods WHERE id = ?")
    .get(id) as Period | null;

  if (!period) {
    db.close();
    return c.json({ error: "Period not found" }, 404);
  }

  const images = db
    .prepare(`
      SELECT
        pi.*,
        m.id as message_id,
        m.text as message_text,
        m.date as message_date,
        m.user_id as message_user_id,
        u.real_name as user_real_name,
        u.display_name as user_display_name,
        u.image_url as user_image_url,
        COUNT(r.id) as reaction_count
      FROM period_images pi
      LEFT JOIN messages m ON m.channel_id = pi.channel AND m.ts = pi.message_ts
      LEFT JOIN users u ON u.id = m.user_id
      LEFT JOIN reactions r ON r.message_id = m.id
      WHERE pi.period_id = ?
      GROUP BY pi.id
      ORDER BY reaction_count DESC
    `)
    .all(id) as (ImageRecord & { message_id: number | null; message_text: string | null; message_date: string | null; message_user_id: string | null; user_real_name: string | null; user_display_name: string | null; user_image_url: string | null; reaction_count: number })[];

  // Get reactions for all images in one query
  const messageIds = images.map((img) => img.message_id).filter((id) => id !== null);
  const reactionsMap = new Map<number, Array<{ emoji: string; count: number }>>();

  if (messageIds.length > 0) {
    const reactions = db
      .prepare(`
        SELECT message_id, emoji, COUNT(*) as count
        FROM reactions
        WHERE message_id IN (${messageIds.map(() => '?').join(',')})
        GROUP BY message_id, emoji
        ORDER BY count DESC
      `)
      .all(...messageIds) as Array<{ message_id: number; emoji: string; count: number }>;

    for (const r of reactions) {
      const list = reactionsMap.get(r.message_id) || [];
      list.push({ emoji: r.emoji, count: r.count });
      reactionsMap.set(r.message_id, list);
    }
  }

  // Attach reactions and message text to images
  const imagesWithReactions = images.map((img) => ({
    ...img,
    reactions: img.message_id ? reactionsMap.get(img.message_id) || [] : [],
    message_text: img.message_text,
    message_date: img.message_date,
    message_user_id: img.message_user_id,
    user_real_name: img.user_real_name,
    user_display_name: img.user_display_name,
    user_image_url: img.user_image_url,
  }));

  // Extract user IDs mentioned in image message texts
  const mentionedUserIds = new Set<string>();
  for (const img of imagesWithReactions) {
    if (img.message_text) {
      const matches = img.message_text.matchAll(/<@(U[A-Z0-9]+)>/g);
      for (const m of matches) {
        mentionedUserIds.add(m[1]);
      }
    }
  }

  // Fetch mentioned users
  const usersMap: Record<string, { name: string; image_url?: string }> = {};
  if (mentionedUserIds.size > 0) {
    const userIds = Array.from(mentionedUserIds);
    const users = db
      .prepare(
        `SELECT id, real_name, display_name, image_url FROM users WHERE id IN (${userIds.map(() => '?').join(',')})`
      )
      .all(...userIds) as Array<{ id: string; real_name: string | null; display_name: string | null; image_url: string | null }>;
    
    for (const u of users) {
      usersMap[u.id] = {
        name: u.display_name || u.real_name || u.id,
        image_url: u.image_url || undefined,
      };
    }
  }

  db.close();

  return c.json({ ...period, images: imagesWithReactions, users: usersMap });
});

// Proxy Slack files with authentication (by URL)
app.get("/api/files", async (c) => {
  const url = c.req.query("url");

  if (!url) {
    return c.json({ error: "Missing url parameter" }, 400);
  }

  return proxySlackFile(c, url);
});

// Proxy Slack files by file ID (looks up URL from database)
app.get("/api/slack-image/:fileId", async (c) => {
  const fileId = c.req.param("fileId");
  const db = getDb();

  const file = db
    .prepare("SELECT url_private FROM files WHERE id = ?")
    .get(fileId) as { url_private: string } | null;

  db.close();

  if (!file || !file.url_private) {
    return c.json({ error: "File not found" }, 404);
  }

  return proxySlackFile(c, file.url_private);
});

async function proxySlackFile(c: any, url: string) {
  const token = process.env.SLACK_TOKEN;

  if (!token) {
    return c.json({ error: "SLACK_TOKEN not configured" }, 500);
  }

  try {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      return c.json(
        { error: `Slack returned ${response.status}` },
        response.status as any
      );
    }

    const contentType = response.headers.get("content-type") || "image/png";
    const body = await response.arrayBuffer();

    return new Response(body, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=86400",
      },
    });
  } catch (error) {
    console.error("Error proxying Slack file:", error);
    return c.json({ error: "Failed to fetch file" }, 500);
  }
}

// Get top reacted messages for a period
app.get("/api/periods/:id/top-messages", (c) => {
  const id = parseInt(c.req.param("id"));
  const limit = parseInt(c.req.query("limit") || "5");
  const sortBy = c.req.query("sort_by") || "reactions"; // "reactions", "replies", or "laughs"
  const db = getDb();

  // Get the period's date range
  const period = db
    .prepare("SELECT start_date, end_date FROM periods WHERE id = ?")
    .get(id) as { start_date: string; end_date: string } | null;

  if (!period) {
    db.close();
    return c.json({ error: "Period not found" }, 404);
  }

  let orderBy: string;
  if (sortBy === "replies") {
    orderBy = "m.reply_count DESC, COUNT(r.id) DESC";
  } else if (sortBy === "laughs") {
    orderBy = "laugh_count DESC, COUNT(r.id) DESC";
  } else {
    orderBy = "COUNT(r.id) DESC, m.reply_count DESC";
  }

  // Build laugh join only when needed
  const needsLaughJoin = sortBy === "laughs";
  const laughEmojiPlaceholders = LAUGH_EMOJIS.map(() => '?').join(',');
  const laughSelect = needsLaughJoin ? ", COALESCE(lc.laugh_count, 0) as laugh_count" : "";
  const laughJoin = needsLaughJoin ? `
    LEFT JOIN (
      SELECT message_id, COUNT(*) as laugh_count
      FROM reactions
      WHERE emoji IN (${laughEmojiPlaceholders})
      GROUP BY message_id
    ) lc ON lc.message_id = m.id` : "";

  const queryParams = needsLaughJoin
    ? [...LAUGH_EMOJIS, period.start_date, period.end_date, limit]
    : [period.start_date, period.end_date, limit];

  // Get top messages by reaction count, reply count, or laugh count
  const messages = db.prepare(`
    SELECT
      m.id,
      m.text,
      m.ts,
      m.date,
      m.channel_id,
      m.reply_count,
      u.id as user_id,
      u.real_name,
      u.display_name,
      u.image_url,
      COUNT(r.id) as reaction_count${laughSelect}
    FROM messages m
    LEFT JOIN users u ON m.user_id = u.id
    LEFT JOIN reactions r ON r.message_id = m.id${laughJoin}
    WHERE m.date >= ? AND m.date <= ?
    GROUP BY m.id
    HAVING COUNT(r.id) > 0 OR m.reply_count > 0${needsLaughJoin ? " OR laugh_count > 0" : ""}
    ORDER BY ${orderBy}
    LIMIT ?
  `).all(...queryParams) as Array<{
    id: number;
    text: string;
    ts: string;
    date: string;
    channel_id: string;
    reply_count: number;
    user_id: string;
    real_name: string | null;
    display_name: string | null;
    image_url: string | null;
    reaction_count: number;
  }>;

  // Get reactions for each message
  const result = messages.map((msg) => {
    const reactions = db.prepare(`
      SELECT emoji, COUNT(*) as count
      FROM reactions
      WHERE message_id = ?
      GROUP BY emoji
      ORDER BY count DESC
    `).all(msg.id) as Array<{ emoji: string; count: number }>;

    return {
      ...msg,
      reactions,
    };
  });

  // Get all users for mention resolution
  const users = db.prepare(`
    SELECT id, real_name, display_name, image_url FROM users
  `).all() as Array<{
    id: string;
    real_name: string | null;
    display_name: string | null;
    image_url: string | null;
  }>;

  const usersMap: Record<string, { name: string; image_url?: string }> = {};
  for (const u of users) {
    usersMap[u.id] = {
      name: u.display_name || u.real_name || u.id,
      image_url: u.image_url || undefined,
    };
  }

  db.close();
  return c.json({ messages: result, users: usersMap });
});

// Get all custom emoji
app.get("/api/emoji", (c) => {
  const db = getDb();
  const emoji = db.prepare("SELECT name, url FROM emoji WHERE url != ''").all() as Array<{
    name: string;
    url: string;
  }>;
  db.close();

  // Return as a map for easy lookup
  const emojiMap: Record<string, string> = {};
  for (const e of emoji) {
    emojiMap[e.name] = e.url;
  }
  return c.json(emojiMap);
});

// Get most used emoji per user, sorted by last message date
app.get("/api/users/emoji-stats", (c) => {
  const customOnly = c.req.query("custom_only") === "true";
  const db = getDb();

  // Get users sorted by last message sent
  const users = db.prepare(`
    SELECT
      u.id,
      u.real_name,
      u.display_name,
      u.image_url,
      MAX(m.date) as last_message_date
    FROM users u
    INNER JOIN messages m ON m.user_id = u.id
    WHERE u.is_bot = 0
    GROUP BY u.id
    ORDER BY last_message_date DESC
  `).all() as Array<{
    id: string;
    real_name: string | null;
    display_name: string | null;
    image_url: string | null;
    last_message_date: string;
  }>;

  // Get all emoji counts in a single query, optionally filtering to custom emoji only
  const allEmojiCounts = customOnly
    ? db.prepare(`
        SELECT r.user_id, r.emoji, COUNT(*) as count
        FROM reactions r
        INNER JOIN emoji e ON e.name = r.emoji
        GROUP BY r.user_id, r.emoji
        ORDER BY r.user_id, count DESC
      `).all() as Array<{ user_id: string; emoji: string; count: number }>
    : db.prepare(`
        SELECT user_id, emoji, COUNT(*) as count
        FROM reactions
        GROUP BY user_id, emoji
        ORDER BY user_id, count DESC
      `).all() as Array<{ user_id: string; emoji: string; count: number }>;

  // Group emoji by user and take top 10
  const emojiByUser = new Map<string, Array<{ emoji: string; count: number }>>();
  for (const row of allEmojiCounts) {
    const userEmoji = emojiByUser.get(row.user_id) || [];
    if (userEmoji.length < 10) {
      userEmoji.push({ emoji: row.emoji, count: row.count });
      emojiByUser.set(row.user_id, userEmoji);
    }
  }

  // Build result
  const result = users
    .filter((user) => emojiByUser.has(user.id))
    .map((user) => ({
      id: user.id,
      name: user.display_name || user.real_name || user.id,
      image_url: user.image_url,
      last_message_date: user.last_message_date,
      top_emoji: emojiByUser.get(user.id) || [],
    }));

  db.close();
  return c.json(result);
});

// Laugh-adjacent emoji names for sorting by laughs
const LAUGH_EMOJIS = [
  // Custom Gather emojis
  'blob-lmao', 'blob_rofl', 'emily-lol', 'evil-giggle', 'evil-giggle2',
  'jake-laugh', 'jingsongjoy', 'joy-head', 'joy-insideout', 'joy-intensifies',
  'laughcry', 'lol', 'lol2', 'lolsob', 'trolol',
  // Unicode emoji names
  'laughing', 'joy', 'joy_cat', 'rolling_on_the_floor_laughing', 'rofl',
  'grin', 'sweat_smile', 'smile', 'smiley', 'grinning',
];

// Search messages with full-text search
app.get("/api/search", (c) => {
  const query = c.req.query("q") || "";
  const limit = parseInt(c.req.query("limit") || "50");
  const offset = parseInt(c.req.query("offset") || "0");
  const sortBy = c.req.query("sort_by") || "reactions"; // "reactions", "replies", or "laughs"
  const fromDate = c.req.query("from_date") || "";
  const toDate = c.req.query("to_date") || "";

  const hasQuery = query.trim().length > 0;

  const db = getDb();

  // Parse Google-style search syntax and convert to FTS5
  // Supports: "exact phrase", -exclude, -"exclude phrase"
  let ftsQuery = "";
  if (hasQuery) {
    const tokens: string[] = [];
    const regex = /(-?"[^"]+"|[^\s]+)/g;
    let match;
    while ((match = regex.exec(query)) !== null) {
      const token = match[1];
      if (token.startsWith('-"') && token.endsWith('"')) {
        // -"phrase" → NOT "phrase"
        tokens.push('NOT ' + token.slice(1));
      } else if (token.startsWith('-')) {
        // -word → NOT word
        tokens.push('NOT ' + token.slice(1));
      } else {
        tokens.push(token);
      }
    }
    ftsQuery = tokens.join(' ');
  }

  let orderBy: string;
  if (sortBy === "replies") {
    orderBy = "m.reply_count DESC, COALESCE(rc.reaction_count, 0) DESC";
  } else if (sortBy === "laughs") {
    orderBy = "COALESCE(lc.laugh_count, 0) DESC, COALESCE(rc.reaction_count, 0) DESC";
  } else {
    orderBy = "COALESCE(rc.reaction_count, 0) DESC, m.reply_count DESC";
  }

  // Build date filter conditions
  const dateConditions: string[] = [];
  const dateParams: string[] = [];
  if (fromDate) {
    dateConditions.push("m.date >= ?");
    dateParams.push(fromDate);
  }
  if (toDate) {
    dateConditions.push("m.date <= ?");
    dateParams.push(toDate);
  }

  // Build laugh emoji filter for the subquery (only when sorting by laughs)
  const needsLaughJoin = sortBy === "laughs";
  const laughEmojiPlaceholders = LAUGH_EMOJIS.map(() => '?').join(',');
  const laughJoin = needsLaughJoin ? `
        LEFT JOIN (
          SELECT message_id, COUNT(*) as laugh_count
          FROM reactions
          WHERE emoji IN (${laughEmojiPlaceholders})
          GROUP BY message_id
        ) lc ON lc.message_id = m.id` : "";

  // Cap count queries at 100k to avoid slow full table scans
  const COUNT_CAP = 100000;

  try {
    let countResult: { total: number };
    let messages: Array<{
      id: number;
      text: string;
      ts: string;
      date: string;
      channel_id: string;
      reply_count: number;
      user_id: string;
      real_name: string | null;
      display_name: string | null;
      image_url: string | null;
      reaction_count: number;
    }>;

    if (hasQuery) {
      // Use FTS5 for text search
      const dateFilter = dateConditions.length > 0 ? " AND " + dateConditions.join(" AND ") : "";

      countResult = db.prepare(`
        SELECT COUNT(*) as total
        FROM messages_fts
        INNER JOIN messages m ON m.id = messages_fts.rowid
        WHERE messages_fts MATCH ?${dateFilter}
      `).get(ftsQuery, ...dateParams) as { total: number };

      const queryParams = needsLaughJoin
        ? [...LAUGH_EMOJIS, ftsQuery, ...dateParams, limit, offset]
        : [ftsQuery, ...dateParams, limit, offset];

      messages = db.prepare(`
        SELECT
          m.id,
          m.text,
          m.ts,
          m.date,
          m.channel_id,
          m.reply_count,
          u.id as user_id,
          u.real_name,
          u.display_name,
          u.image_url,
          COALESCE(rc.reaction_count, 0) as reaction_count
        FROM messages_fts
        INNER JOIN messages m ON m.id = messages_fts.rowid
        LEFT JOIN users u ON m.user_id = u.id
        LEFT JOIN (
          SELECT message_id, COUNT(*) as reaction_count
          FROM reactions
          GROUP BY message_id
        ) rc ON rc.message_id = m.id${laughJoin}
        WHERE messages_fts MATCH ?${dateFilter}
        ORDER BY ${orderBy}, m.date DESC
        LIMIT ? OFFSET ?
      `).all(...queryParams) as typeof messages;
    } else {
      // No query - browse all messages
      const dateFilter = dateConditions.length > 0 ? "WHERE " + dateConditions.join(" AND ") : "";
      const hasFilters = dateConditions.length > 0;

      // Use capped count for unfiltered queries to avoid slow COUNT(*)
      if (hasFilters) {
        countResult = db.prepare(`
          SELECT COUNT(*) as total
          FROM messages m
          ${dateFilter}
        `).get(...dateParams) as { total: number };
      } else {
        // For unfiltered, use a capped count
        countResult = db.prepare(`
          SELECT COUNT(*) as total FROM (
            SELECT 1 FROM messages LIMIT ${COUNT_CAP + 1}
          )
        `).get() as { total: number };
      }

      const queryParams = needsLaughJoin
        ? [...LAUGH_EMOJIS, ...dateParams, limit, offset]
        : [...dateParams, limit, offset];

      messages = db.prepare(`
        SELECT
          m.id,
          m.text,
          m.ts,
          m.date,
          m.channel_id,
          m.reply_count,
          u.id as user_id,
          u.real_name,
          u.display_name,
          u.image_url,
          COALESCE(rc.reaction_count, 0) as reaction_count
        FROM messages m
        LEFT JOIN users u ON m.user_id = u.id
        LEFT JOIN (
          SELECT message_id, COUNT(*) as reaction_count
          FROM reactions
          GROUP BY message_id
        ) rc ON rc.message_id = m.id${laughJoin}
        ${dateFilter}
        ORDER BY ${orderBy}, m.date DESC
        LIMIT ? OFFSET ?
      `).all(...queryParams) as typeof messages;
    }

  // Batch fetch reactions and files for all messages (avoid N+1 queries)
  const messageIds = messages.map(m => m.id);

  const reactionsMap = new Map<number, Array<{ emoji: string; count: number }>>();
  const filesMap = new Map<number, Array<{ id: string; url_private: string; name: string | null; filetype: string | null }>>();

  if (messageIds.length > 0) {
    const placeholders = messageIds.map(() => '?').join(',');

    // Batch fetch all reactions
    const allReactions = db.prepare(`
      SELECT message_id, emoji, COUNT(*) as count
      FROM reactions
      WHERE message_id IN (${placeholders})
      GROUP BY message_id, emoji
      ORDER BY message_id, count DESC
    `).all(...messageIds) as Array<{ message_id: number; emoji: string; count: number }>;

    for (const r of allReactions) {
      if (!reactionsMap.has(r.message_id)) {
        reactionsMap.set(r.message_id, []);
      }
      reactionsMap.get(r.message_id)!.push({ emoji: r.emoji, count: r.count });
    }

    // Batch fetch all files
    const allFiles = db.prepare(`
      SELECT message_id, id, url_private, name, filetype
      FROM files
      WHERE message_id IN (${placeholders})
      AND filetype IN ('png', 'jpg', 'jpeg', 'gif', 'webp')
    `).all(...messageIds) as Array<{ message_id: number; id: string; url_private: string; name: string | null; filetype: string | null }>;

    for (const f of allFiles) {
      if (!filesMap.has(f.message_id)) {
        filesMap.set(f.message_id, []);
      }
      filesMap.get(f.message_id)!.push({ id: f.id, url_private: f.url_private, name: f.name, filetype: f.filetype });
    }
  }

  const result = messages.map((msg) => ({
    ...msg,
    reactions: reactionsMap.get(msg.id) || [],
    files: filesMap.get(msg.id) || [],
  }));

  // Get all users for mention resolution
  const users = db.prepare(`
    SELECT id, real_name, display_name, image_url FROM users
  `).all() as Array<{
    id: string;
    real_name: string | null;
    display_name: string | null;
    image_url: string | null;
  }>;

  const usersMap: Record<string, { name: string; image_url?: string }> = {};
  for (const u of users) {
    usersMap[u.id] = {
      name: u.display_name || u.real_name || u.id,
      image_url: u.image_url || undefined,
    };
  }

    db.close();
    return c.json({ messages: result, users: usersMap, total: countResult.total });
  } catch (e) {
    db.close();
    // Return empty results for invalid FTS syntax
    return c.json({ messages: [], users: {}, total: 0, error: "Invalid search syntax" });
  }
});

// Health check
app.get("/api/health", (c) => {
  return c.json({ status: "ok" });
});

// Fallback to index.html for SPA routing
app.get("*", async (c) => {
  const indexPath = path.join(import.meta.dir, "../client/dist/index.html");
  const file = Bun.file(indexPath);
  if (await file.exists()) {
    return c.html(await file.text());
  }
  return c.notFound();
});

const port = parseInt(process.env.PORT || "3001");

console.log(`Server running at http://localhost:${port}`);

export default {
  port,
  fetch: app.fetch,
};

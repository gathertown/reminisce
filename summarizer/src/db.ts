import { Database } from "bun:sqlite";
import path from "path";

export const DB_PATH = path.join(import.meta.dir, "../../data/reminisce.db");

export function getDb() {
  const db = new Database(DB_PATH, { create: true });
  db.exec("PRAGMA journal_mode = WAL");
  return db;
}

export function initDb() {
  const db = getDb();

  // Slack data tables
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT,
      real_name TEXT,
      display_name TEXT,
      email TEXT,
      image_url TEXT,
      is_bot INTEGER DEFAULT 0,
      is_admin INTEGER DEFAULT 0,
      deleted INTEGER DEFAULT 0
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,  -- 'channel', 'group', 'dm', 'mpim'
      is_archived INTEGER DEFAULT 0,
      created INTEGER,
      creator TEXT,
      topic TEXT,
      purpose TEXT
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY,
      channel_id TEXT NOT NULL,
      user_id TEXT,
      ts TEXT NOT NULL,
      date TEXT NOT NULL,  -- YYYY-MM-DD for easy querying
      text TEXT,
      thread_ts TEXT,
      reply_count INTEGER DEFAULT 0,
      has_files INTEGER DEFAULT 0,
      UNIQUE(channel_id, ts)
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      message_id INTEGER,
      channel_id TEXT,
      message_ts TEXT,
      name TEXT,
      filetype TEXT,
      url_private TEXT,
      FOREIGN KEY (message_id) REFERENCES messages(id)
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS reactions (
      id INTEGER PRIMARY KEY,
      message_id INTEGER NOT NULL,
      emoji TEXT NOT NULL,
      user_id TEXT NOT NULL,
      FOREIGN KEY (message_id) REFERENCES messages(id),
      UNIQUE(message_id, emoji, user_id)
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS emoji (
      name TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      is_alias INTEGER DEFAULT 0,
      alias_for TEXT
    )
  `);

  // Summary tables
  db.exec(`
    CREATE TABLE IF NOT EXISTS periods (
      id INTEGER PRIMARY KEY,
      type TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      label TEXT NOT NULL,
      summary TEXT,
      title TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(type, start_date)
    )
  `);

  // Migration: add title column if it doesn't exist
  try {
    db.exec("ALTER TABLE periods ADD COLUMN title TEXT");
  } catch {
    // Column already exists
  }

  // Migration: add description columns to files table
  try {
    db.exec("ALTER TABLE files ADD COLUMN description TEXT");
  } catch {
    // Column already exists
  }
  try {
    db.exec("ALTER TABLE files ADD COLUMN description_error TEXT");
  } catch {
    // Column already exists
  }
  try {
    db.exec("ALTER TABLE files ADD COLUMN description_generated_at TEXT");
  } catch {
    // Column already exists
  }

  // Migration: add caption column to period_images table
  try {
    db.exec("ALTER TABLE period_images ADD COLUMN caption TEXT");
  } catch {
    // Column already exists
  }

  // Migration: add thread_id column to periods table
  try {
    db.exec("ALTER TABLE periods ADD COLUMN thread_id TEXT");
  } catch {
    // Column already exists
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS period_images (
      id INTEGER PRIMARY KEY,
      period_id INTEGER NOT NULL,
      file_id TEXT,
      slack_url TEXT NOT NULL,
      filename TEXT,
      filetype TEXT,
      channel TEXT,
      message_ts TEXT,
      FOREIGN KEY (period_id) REFERENCES periods(id)
    )
  `);

  // Google Docs table
  db.exec(`
    CREATE TABLE IF NOT EXISTS google_docs (
      id TEXT PRIMARY KEY,
      title TEXT,
      owner_email TEXT,
      created_time TEXT,
      modified_time TEXT,
      web_view_link TEXT,
      markdown_content TEXT,
      plain_text_content TEXT,
      word_count INTEGER,
      imported_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Google Slides tables
  db.exec(`
    CREATE TABLE IF NOT EXISTS google_presentations (
      id TEXT PRIMARY KEY,
      title TEXT,
      owner_email TEXT,
      created_time TEXT,
      modified_time TEXT,
      web_view_link TEXT,
      page_width_pt REAL,
      page_height_pt REAL,
      imported_at TEXT DEFAULT CURRENT_TIMESTAMP,
      source TEXT DEFAULT 'google_slides'
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS google_slides (
      id INTEGER PRIMARY KEY,
      presentation_id TEXT NOT NULL,
      slide_object_id TEXT NOT NULL,
      slide_index INTEGER NOT NULL,
      extracted_text TEXT,
      extracted_markdown TEXT,
      speaker_notes_text TEXT,
      thumbnail_mime_type TEXT,
      thumbnail_size TEXT,
      image_path TEXT,
      image_sha256 TEXT,
      vision_description TEXT,
      vision_error TEXT,
      vision_model TEXT,
      vision_generated_at TEXT,
      UNIQUE(presentation_id, slide_object_id),
      FOREIGN KEY (presentation_id) REFERENCES google_presentations(id)
    )
  `);

  // Indexes
  db.exec("CREATE INDEX IF NOT EXISTS idx_messages_date ON messages(date)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_messages_user ON messages(user_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_files_channel ON files(channel_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_reactions_message ON reactions(message_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_reactions_emoji ON reactions(emoji)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_periods_type ON periods(type)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_period_images_period ON period_images(period_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_google_slides_presentation ON google_slides(presentation_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_google_slides_vision_generated ON google_slides(vision_generated_at)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_google_docs_modified ON google_docs(modified_time)");

  db.close();
  console.log("Database initialized at", DB_PATH);
}

export interface Period {
  id: number;
  type: "week" | "month" | "quarter";
  start_date: string;
  end_date: string;
  label: string;
  summary: string | null;
  title: string | null;
  thread_id: string | null;
  created_at: string;
}

export interface ImageRecord {
  id: number;
  period_id: number;
  file_id: string | null;
  slack_url: string;
  filename: string | null;
  filetype: string | null;
  channel: string | null;
  message_ts: string | null;
  caption: string | null;
}

export function insertPeriod(
  db: Database,
  period: Omit<Period, "id" | "created_at">
): number {
  const stmt = db.prepare(`
    INSERT INTO periods (type, start_date, end_date, label, summary)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(type, start_date) DO UPDATE SET
      summary = excluded.summary,
      end_date = excluded.end_date,
      label = excluded.label
    RETURNING id
  `);
  const result = stmt.get(
    period.type,
    period.start_date,
    period.end_date,
    period.label,
    period.summary
  ) as { id: number };

  return result.id;
}

export function insertPeriodImage(
  db: Database,
  image: Omit<ImageRecord, "id">
): number {
  const stmt = db.prepare(`
    INSERT INTO period_images (period_id, file_id, slack_url, filename, filetype, channel, message_ts, caption)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    RETURNING id
  `);
  const result = stmt.get(
    image.period_id,
    image.file_id,
    image.slack_url,
    image.filename,
    image.filetype,
    image.channel,
    image.message_ts,
    image.caption
  ) as { id: number };
  return result.id;
}

export function clearPeriodImages(db: Database, periodId: number) {
  db.prepare("DELETE FROM period_images WHERE period_id = ?").run(periodId);
}

export function updatePeriodTitle(db: Database, periodId: number, title: string) {
  db.prepare("UPDATE periods SET title = ? WHERE id = ?").run(title, periodId);
}

export function getPeriodsWithSummaryNoTitle(
  db: Database,
  type?: string,
  startDate?: string,
  endDate?: string
): Period[] {
  let query = "SELECT * FROM periods WHERE summary IS NOT NULL AND (title IS NULL OR title = '')";
  const params: string[] = [];
  
  if (type) {
    query += " AND type = ?";
    params.push(type);
  }
  if (startDate) {
    query += " AND start_date >= ?";
    params.push(startDate);
  }
  if (endDate) {
    query += " AND start_date <= ?";
    params.push(endDate);
  }
  
  query += " ORDER BY start_date";
  return db.prepare(query).all(...params) as Period[];
}

export function getMessageCountForDateRange(db: Database, startDate: string, endDate: string): number {
  const result = db.prepare(`
    SELECT COUNT(*) as count FROM messages
    WHERE date >= ? AND date <= ?
  `).get(startDate, endDate) as { count: number };
  return result.count;
}

export function getFileCountForDateRange(db: Database, startDate: string, endDate: string): number {
  const result = db.prepare(`
    SELECT COUNT(*) as count FROM files f
    JOIN messages m ON f.message_id = m.id
    WHERE m.date >= ? AND m.date <= ?
  `).get(startDate, endDate) as { count: number };
  return result.count;
}

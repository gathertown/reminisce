import { Database } from "bun:sqlite";
import type { Context, Next } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import path from "path";

const DB_PATH = path.join(import.meta.dir, "../../data/reminisce.db");

// Get a writable database connection for auth operations
export function getAuthDb() {
  return new Database(DB_PATH, { create: true });
}

// Initialize auth tables
export function initAuthTables() {
  const db = getAuthDb();

  db.exec(`
    CREATE TABLE IF NOT EXISTS auth_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      role TEXT NOT NULL DEFAULT 'viewer',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS magic_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      token TEXT UNIQUE NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS auth_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);

  db.exec("CREATE INDEX IF NOT EXISTS idx_auth_users_email ON auth_users(email)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_magic_links_token ON magic_links(token)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_magic_links_email ON magic_links(email)");

  // Seed first admin if env var provided
  const firstAdmin = process.env.FIRST_ADMIN_EMAIL;
  if (firstAdmin) {
    db.prepare(`
      INSERT OR IGNORE INTO auth_users (email, role) VALUES (?, 'admin')
    `).run(firstAdmin);
  }

  // Initialize allowed domains setting if not exists (empty by default)
  db.prepare(`
    INSERT OR IGNORE INTO auth_settings (key, value) VALUES ('allowed_domains', '[]')
  `).run();

  db.close();
  console.log("Auth tables initialized");
}

// JWT utilities using Web Crypto API
const JWT_ALGORITHM = { name: "HMAC", hash: "SHA-256" };
const JWT_EXPIRY_DAYS = 7;

function base64UrlEncode(data: Uint8Array | string): string {
  const str = typeof data === "string" ? data : new TextDecoder().decode(data);
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function base64UrlDecode(str: string): string {
  const padded = str + "=".repeat((4 - (str.length % 4)) % 4);
  return atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
}

async function getSigningKey(secret: string): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    JWT_ALGORITHM,
    false,
    ["sign", "verify"]
  );
}

export interface JwtPayload {
  userId: number;
  email: string;
  role: "viewer" | "admin";
  exp: number;
  iat: number;
}

export async function signJwt(
  payload: Omit<JwtPayload, "exp" | "iat">,
  secret: string
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: JwtPayload = {
    ...payload,
    iat: now,
    exp: now + JWT_EXPIRY_DAYS * 24 * 60 * 60,
  };

  const header = { alg: "HS256", typ: "JWT" };
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(fullPayload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const key = await getSigningKey(secret);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(signingInput)
  );

  const encodedSignature = base64UrlEncode(
    String.fromCharCode(...new Uint8Array(signature))
  );

  return `${signingInput}.${encodedSignature}`;
}

export async function verifyJwt(
  token: string,
  secret: string
): Promise<JwtPayload | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;

    const [encodedHeader, encodedPayload, encodedSignature] = parts;
    const signingInput = `${encodedHeader}.${encodedPayload}`;

    const key = await getSigningKey(secret);
    const signatureBytes = Uint8Array.from(
      base64UrlDecode(encodedSignature),
      (c) => c.charCodeAt(0)
    );

    const isValid = await crypto.subtle.verify(
      "HMAC",
      key,
      signatureBytes,
      new TextEncoder().encode(signingInput)
    );

    if (!isValid) return null;

    const payload = JSON.parse(base64UrlDecode(encodedPayload)) as JwtPayload;

    // Check expiration
    if (payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}

// Generate secure random token for magic links
export function generateToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Auth middleware - requires authentication
export function requireAuth() {
  return async (c: Context, next: Next) => {
    const token = getCookie(c, "auth_token");
    if (!token) {
      return c.json({ error: "Unauthorized" }, 401);
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      console.error("JWT_SECRET not configured");
      return c.json({ error: "Server configuration error" }, 500);
    }

    const payload = await verifyJwt(token, secret);
    if (!payload) {
      return c.json({ error: "Invalid or expired token" }, 401);
    }

    c.set("user", payload);
    await next();
  };
}

// Auth middleware - requires admin role
export function requireAdmin() {
  return async (c: Context, next: Next) => {
    const user = c.get("user") as JwtPayload | undefined;
    if (!user || user.role !== "admin") {
      return c.json({ error: "Forbidden" }, 403);
    }
    await next();
  };
}

// Cookie utilities
export function setAuthCookie(c: Context, token: string) {
  setCookie(c, "auth_token", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "Lax",
    maxAge: JWT_EXPIRY_DAYS * 24 * 60 * 60,
    path: "/",
  });
}

export function clearAuthCookie(c: Context) {
  deleteCookie(c, "auth_token", { path: "/" });
}

// Auth user types
export interface AuthUser {
  id: number;
  email: string;
  role: "viewer" | "admin";
  created_at: string;
  updated_at: string;
}

export interface MagicLink {
  id: number;
  email: string;
  token: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

// Settings helpers
export function getAllowedDomains(db: ReturnType<typeof getAuthDb>): string[] {
  const row = db.prepare("SELECT value FROM auth_settings WHERE key = 'allowed_domains'").get() as { value: string } | null;
  if (!row) return [];
  try {
    return JSON.parse(row.value);
  } catch {
    return [];
  }
}

export function setAllowedDomains(db: ReturnType<typeof getAuthDb>, domains: string[]): void {
  db.prepare("INSERT OR REPLACE INTO auth_settings (key, value) VALUES ('allowed_domains', ?)").run(JSON.stringify(domains));
}

export function isEmailDomainAllowed(email: string, allowedDomains: string[]): boolean {
  const domain = email.split("@")[1]?.toLowerCase();
  if (!domain) return false;
  return allowedDomains.some(d => d.toLowerCase() === domain);
}

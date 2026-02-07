export interface Period {
  id: number;
  type: "week" | "month" | "quarter";
  start_date: string;
  end_date: string;
  label: string;
  summary: string | null;
  title: string | null;
  has_summary?: number;
  created_at: string;
}

export interface ImageRecord {
  id: number;
  period_id: number;
  slack_url: string;
  filename: string | null;
  filetype: string | null;
  channel: string | null;
  message_ts: string | null;
  caption: string | null;
  reaction_count?: number;
  reactions?: Array<{ emoji: string; count: number }>;
  message_text?: string | null;
  message_date?: string | null;
  message_user_id?: string | null;
  user_real_name?: string | null;
  user_display_name?: string | null;
  user_image_url?: string | null;
}

export interface PeriodWithImages extends Period {
  images: ImageRecord[];
  // Users mentioned in image message texts
  users?: UsersMap;
  // Pre-fetched top messages data for coordinated loading
  prefetchedTopMessages?: TopMessagesResponse;
}

const API_BASE = "/api";

export async function fetchPeriods(type: string): Promise<Period[]> {
  const response = await fetch(`${API_BASE}/periods?type=${type}`);
  if (!response.ok) throw new Error("Failed to fetch periods");
  return response.json();
}

export async function fetchPeriod(id: number): Promise<PeriodWithImages> {
  const response = await fetch(`${API_BASE}/periods/${id}`);
  if (!response.ok) throw new Error("Failed to fetch period");
  return response.json();
}

export function getImageProxyUrl(slackUrl: string): string {
  return `${API_BASE}/files?url=${encodeURIComponent(slackUrl)}`;
}

export interface Reaction {
  emoji: string;
  count: number;
}

export interface FileRecord {
  id: string;
  url_private: string;
  name: string | null;
  filetype: string | null;
}

export interface TopMessage {
  id: number;
  text: string;
  ts: string;
  date: string;
  channel_id: string;
  user_id: string;
  real_name: string | null;
  display_name: string | null;
  image_url: string | null;
  reaction_count: number;
  reply_count: number;
  reactions: Reaction[];
  files?: FileRecord[];
}

export interface UsersMap {
  [userId: string]: { name: string; image_url?: string };
}

export interface TopMessagesResponse {
  messages: TopMessage[];
  users: UsersMap;
}

export type SortBy = "reactions" | "replies" | "laughs";

export async function fetchTopMessages(periodId: number, limit = 5, sortBy: SortBy = "reactions"): Promise<TopMessagesResponse> {
  const response = await fetch(`${API_BASE}/periods/${periodId}/top-messages?limit=${limit}&sort_by=${sortBy}`);
  if (!response.ok) throw new Error("Failed to fetch top messages");
  return response.json();
}

export type EmojiMap = Record<string, string>;

let cachedEmoji: EmojiMap | null = null;

export async function fetchEmoji(): Promise<EmojiMap> {
  if (cachedEmoji) return cachedEmoji;

  const response = await fetch(`${API_BASE}/emoji`);
  if (!response.ok) return {};
  cachedEmoji = await response.json();
  return cachedEmoji || {};
}

export interface SearchResponse {
  messages: TopMessage[];
  users: UsersMap;
  total: number;
}

export interface SearchOptions {
  limit?: number;
  offset?: number;
  sortBy?: SortBy;
  fromDate?: string;
  toDate?: string;
}

export interface UserEmojiStats {
  id: string;
  name: string;
  image_url: string | null;
  last_message_date: string;
  top_emoji: Array<{ emoji: string; count: number }>;
}

export async function fetchUserEmojiStats(customOnly = false): Promise<UserEmojiStats[]> {
  const params = customOnly ? "?custom_only=true" : "";
  const response = await fetch(`${API_BASE}/users/emoji-stats${params}`);
  if (!response.ok) throw new Error("Failed to fetch user emoji stats");
  return response.json();
}

export async function searchMessages(query: string, options: SearchOptions = {}): Promise<SearchResponse> {
  const { limit = 50, offset = 0, sortBy = "reactions", fromDate, toDate } = options;
  const params = new URLSearchParams({
    q: query,
    limit: limit.toString(),
    offset: offset.toString(),
    sort_by: sortBy,
  });
  if (fromDate) params.set("from_date", fromDate);
  if (toDate) params.set("to_date", toDate);

  const response = await fetch(`${API_BASE}/search?${params}`);
  if (!response.ok) throw new Error("Failed to search messages");
  return response.json();
}

// ============================================
// Auth API
// ============================================

export interface AuthUser {
  id: number;
  email: string;
  role: "viewer" | "admin";
}

export interface AuthUserFull extends AuthUser {
  created_at: string;
  updated_at: string;
}

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  const response = await fetch(`${API_BASE}/auth/me`);
  if (!response.ok) return null;
  const data = await response.json();
  return data.user;
}

export async function requestMagicLink(email: string): Promise<{ success: boolean; error?: string }> {
  const response = await fetch(`${API_BASE}/auth/request-link`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });

  if (!response.ok) {
    const data = await response.json();
    return { success: false, error: data.error || "Failed to send magic link" };
  }

  return { success: true };
}

export async function logout(): Promise<void> {
  await fetch(`${API_BASE}/auth/logout`, { method: "POST" });
}

// ============================================
// Admin API
// ============================================

export async function fetchUsers(): Promise<AuthUserFull[]> {
  const response = await fetch(`${API_BASE}/admin/users`);
  if (!response.ok) throw new Error("Failed to fetch users");
  return response.json();
}

export async function inviteUser(email: string, role: "viewer" | "admin" = "viewer"): Promise<AuthUserFull> {
  const response = await fetch(`${API_BASE}/admin/users`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, role }),
  });

  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || "Failed to invite user");
  }

  return response.json();
}

export async function updateUserRole(userId: number, role: "viewer" | "admin"): Promise<AuthUserFull> {
  const response = await fetch(`${API_BASE}/admin/users/${userId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role }),
  });

  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || "Failed to update user");
  }

  return response.json();
}

export async function deleteUser(userId: number): Promise<void> {
  const response = await fetch(`${API_BASE}/admin/users/${userId}`, {
    method: "DELETE",
  });

  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || "Failed to delete user");
  }
}

export async function resendInvite(userId: number): Promise<void> {
  const response = await fetch(`${API_BASE}/admin/users/${userId}/resend-invite`, {
    method: "POST",
  });

  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || "Failed to resend invite");
  }
}

export async function getAllowedDomains(): Promise<string[]> {
  const response = await fetch(`${API_BASE}/admin/allowed-domains`);
  if (!response.ok) throw new Error("Failed to fetch allowed domains");
  const data = await response.json();
  return data.domains;
}

export async function setAllowedDomains(domains: string[]): Promise<string[]> {
  const response = await fetch(`${API_BASE}/admin/allowed-domains`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ domains }),
  });

  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || "Failed to update allowed domains");
  }

  const data = await response.json();
  return data.domains;
}

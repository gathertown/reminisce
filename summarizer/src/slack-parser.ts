import { readdir, readFile } from "fs/promises";
import path from "path";
import { formatDateForFile } from "./periods";

export interface SlackMessage {
  user?: string;
  type: string;
  subtype?: string;
  ts: string;
  text?: string;
  user_profile?: {
    real_name?: string;
    display_name?: string;
  };
  files?: SlackFile[];
  thread_ts?: string;
  reply_count?: number;
}

export interface SlackFile {
  id: string;
  name?: string;
  filetype?: string;
  url_private?: string;
  url_private_download?: string;
}

export interface SlackUser {
  id: string;
  name: string;
  real_name: string;
  profile: {
    display_name?: string;
    real_name?: string;
  };
}

export interface SlackChannel {
  id: string;
  name: string;
  is_archived: boolean;
}

export interface ParsedMessage {
  channel: string;
  user: string;
  text: string;
  ts: string;
  date: Date;
  files: SlackFile[];
}

export interface ImageInfo {
  slack_url: string;
  filename: string | null;
  filetype: string | null;
  channel: string;
  message_ts: string;
}

const SLACK_EXPORT_PATH = path.join(import.meta.dir, "../../slack_export");

let usersCache: Map<string, SlackUser> | null = null;
let channelsCache: Map<string, SlackChannel> | null = null;

export async function loadUsers(): Promise<Map<string, SlackUser>> {
  if (usersCache) return usersCache;

  const usersPath = path.join(SLACK_EXPORT_PATH, "users.json");
  const content = await readFile(usersPath, "utf-8");
  const users: SlackUser[] = JSON.parse(content);

  usersCache = new Map(users.map((u) => [u.id, u]));
  return usersCache;
}

export async function loadChannels(): Promise<Map<string, SlackChannel>> {
  if (channelsCache) return channelsCache;

  const channelsPath = path.join(SLACK_EXPORT_PATH, "channels.json");
  const content = await readFile(channelsPath, "utf-8");
  const channels: SlackChannel[] = JSON.parse(content);

  channelsCache = new Map(channels.map((c) => [c.id, c]));

  // Also load groups (private channels)
  try {
    const groupsPath = path.join(SLACK_EXPORT_PATH, "groups.json");
    const groupsContent = await readFile(groupsPath, "utf-8");
    const groups: SlackChannel[] = JSON.parse(groupsContent);
    for (const g of groups) {
      channelsCache.set(g.id, g);
    }
  } catch {
    // groups.json may not exist
  }

  return channelsCache;
}

export async function getChannelFolders(): Promise<string[]> {
  const entries = await readdir(SLACK_EXPORT_PATH, { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
}

export async function getMessagesForDateRange(
  startDate: Date,
  endDate: Date
): Promise<{ messages: ParsedMessage[]; images: ImageInfo[] }> {
  const users = await loadUsers();
  const channelFolders = await getChannelFolders();

  const messages: ParsedMessage[] = [];
  const images: ImageInfo[] = [];

  // Generate all dates in range
  const dates: string[] = [];
  const current = new Date(startDate);
  while (current <= endDate) {
    dates.push(formatDateForFile(current));
    current.setDate(current.getDate() + 1);
  }

  for (const channelFolder of channelFolders) {
    const channelPath = path.join(SLACK_EXPORT_PATH, channelFolder);

    for (const dateStr of dates) {
      const filePath = path.join(channelPath, `${dateStr}.json`);

      try {
        const content = await readFile(filePath, "utf-8");
        const dayMessages: SlackMessage[] = JSON.parse(content);

        for (const msg of dayMessages) {
          if (msg.type !== "message") continue;
          if (msg.subtype && msg.subtype !== "file_share") continue;

          const userName = getUserName(msg, users);
          const text = msg.text || "";

          messages.push({
            channel: channelFolder,
            user: userName,
            text: resolveUserMentions(text, users),
            ts: msg.ts,
            date: new Date(parseFloat(msg.ts) * 1000),
            files: msg.files || [],
          });

          // Extract images
          if (msg.files) {
            for (const file of msg.files) {
              if (isImageFile(file)) {
                images.push({
                  slack_url: file.url_private || file.url_private_download || "",
                  filename: file.name || null,
                  filetype: file.filetype || null,
                  channel: channelFolder,
                  message_ts: msg.ts,
                });
              }
            }
          }
        }
      } catch {
        // File doesn't exist for this date, skip
      }
    }
  }

  // Sort messages by timestamp
  messages.sort((a, b) => parseFloat(a.ts) - parseFloat(b.ts));

  return { messages, images };
}

function getUserName(msg: SlackMessage, users: Map<string, SlackUser>): string {
  if (msg.user_profile?.real_name) {
    return msg.user_profile.real_name;
  }
  if (msg.user_profile?.display_name) {
    return msg.user_profile.display_name;
  }
  if (msg.user) {
    const user = users.get(msg.user);
    if (user) {
      return user.real_name || user.profile?.display_name || user.name;
    }
    return msg.user;
  }
  return "Unknown";
}

function resolveUserMentions(text: string, users: Map<string, SlackUser>): string {
  return text.replace(/<@([A-Z0-9]+)>/g, (_, userId) => {
    const user = users.get(userId);
    if (user) {
      return `@${user.real_name || user.name}`;
    }
    return `@${userId}`;
  });
}

function isImageFile(file: SlackFile): boolean {
  const imageTypes = ["png", "jpg", "jpeg", "gif", "webp", "bmp"];
  return imageTypes.includes(file.filetype?.toLowerCase() || "");
}

export function formatMessagesForPrompt(
  messages: ParsedMessage[],
  maxLength: number = 100000
): string {
  // Group messages by channel
  const byChannel = new Map<string, ParsedMessage[]>();
  for (const msg of messages) {
    if (!byChannel.has(msg.channel)) {
      byChannel.set(msg.channel, []);
    }
    byChannel.get(msg.channel)!.push(msg);
  }

  let output = "";

  for (const [channel, channelMessages] of byChannel) {
    if (channelMessages.length === 0) continue;

    output += `\n=== #${channel} ===\n`;
    for (const msg of channelMessages) {
      const line = `${msg.user}: ${msg.text}\n`;
      if (output.length + line.length > maxLength) {
        output += "\n[...truncated...]\n";
        return output;
      }
      output += line;
    }
  }

  return output;
}

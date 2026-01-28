import { UNICODE_EMOJI } from "./emoji-map";

// Strip skin tone modifiers from emoji names
export function normalizeEmojiName(name: string): string {
  return name.replace(/::skin-tone-\d+$/, "").replace(/:skin-tone-\d+$/, "");
}

export type EmojiResult =
  | { type: "image"; url: string; alt: string }
  | { type: "unicode"; char: string }
  | { type: "text"; text: string };

// Resolve an emoji name to either a custom image URL, unicode character, or fallback text
export function resolveEmoji(
  name: string,
  customEmojiMap: Record<string, string>
): EmojiResult {
  const normalized = normalizeEmojiName(name);

  // Check for custom emoji first
  if (customEmojiMap[normalized]) {
    return { type: "image", url: customEmojiMap[normalized], alt: `:${normalized}:` };
  }

  // Fall back to unicode emoji
  if (UNICODE_EMOJI[normalized]) {
    return { type: "unicode", char: UNICODE_EMOJI[normalized] };
  }

  // Unknown emoji - return text fallback
  return { type: "text", text: `:${normalized}:` };
}

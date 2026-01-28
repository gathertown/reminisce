import React from "react";
import type { EmojiMap } from "../api";
import EmojiDisplay from "./EmojiDisplay";

interface Props {
  text: string;
  users: Record<string, { name: string; image_url?: string }>;
  emojiMap: EmojiMap;
}

const HTML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

function decodeHtmlEntities(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g, (match) => HTML_ENTITIES[match] || match);
}

export default function SlackMessage({ text, users, emojiMap }: Props) {
  const decoded = decodeHtmlEntities(text);
  const rendered = parseSlackMessage(decoded, users, emojiMap);
  return <>{rendered}</>;
}

function parseSlackMessage(
  text: string,
  users: Record<string, { name: string; image_url?: string }>,
  emojiMap: EmojiMap
): React.ReactNode[] {
  const result: React.ReactNode[] = [];
  let remaining = text;
  let key = 0;

  while (remaining.length > 0) {
    // Find the next special pattern
    const patterns = [
      { regex: /<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/, type: "user" },
      { regex: /<#([C][A-Z0-9]+)\|([^>]+)>/, type: "channel" },
      { regex: /<!(channel|here|everyone)(?:\|[^>]*)?>/, type: "broadcast" },
      { regex: /<!subteam\^[A-Z0-9]+\|@([^>]+)>/, type: "subteam" },
      { regex: /<(https?:\/\/[^|>]+)(?:\|([^>]+))?>/, type: "link" },
      { regex: /<(mailto:[^|>]+)(?:\|([^>]+))?>/, type: "mailto" },
      { regex: /:([a-z0-9_+\-]+):/, type: "emoji" },
      { regex: /\*([^*]+)\*/, type: "bold" },
      { regex: /_([^_]+)_/, type: "italic" },
      { regex: /`([^`]+)`/, type: "code" },
    ];

    let earliestMatch: { index: number; match: RegExpExecArray; type: string } | null = null;

    for (const { regex, type } of patterns) {
      const match = regex.exec(remaining);
      if (match && (earliestMatch === null || match.index < earliestMatch.index)) {
        earliestMatch = { index: match.index, match, type };
      }
    }

    if (!earliestMatch) {
      // No more patterns, add remaining text
      result.push(remaining);
      break;
    }

    // Add text before the match
    if (earliestMatch.index > 0) {
      result.push(remaining.slice(0, earliestMatch.index));
    }

    const { match, type } = earliestMatch;

    switch (type) {
      case "user": {
        const userId = match[1];
        const user = users[userId];
        const displayName = user?.name || userId;
        result.push(
          <span key={key++} style={styles.mention}>
            @{displayName}
          </span>
        );
        break;
      }
      case "channel": {
        const channelName = match[2];
        result.push(
          <span key={key++} style={styles.channel}>
            #{channelName}
          </span>
        );
        break;
      }
      case "broadcast": {
        const broadcastType = match[1];
        result.push(
          <span key={key++} style={styles.mention}>
            @{broadcastType}
          </span>
        );
        break;
      }
      case "subteam": {
        const groupName = match[1];
        result.push(
          <span key={key++} style={styles.mention}>
            @{groupName}
          </span>
        );
        break;
      }
      case "link":
      case "mailto": {
        const url = match[1];
        const label = match[2] || url.replace(/^https?:\/\//, "").replace(/^mailto:/, "");
        result.push(
          <a key={key++} href={url} style={styles.link} target="_blank" rel="noopener noreferrer">
            {label}
          </a>
        );
        break;
      }
      case "emoji": {
        const emojiName = match[1];
        result.push(
          <EmojiDisplay key={key++} name={emojiName} emojiMap={emojiMap} size={20} />
        );
        break;
      }
      case "bold":
        result.push(<strong key={key++}>{parseSlackMessage(match[1], users, emojiMap)}</strong>);
        break;
      case "italic":
        result.push(<em key={key++}>{parseSlackMessage(match[1], users, emojiMap)}</em>);
        break;
      case "code":
        result.push(<code key={key++} style={styles.code}>{match[1]}</code>);
        break;
    }

    remaining = remaining.slice(earliestMatch.index + match[0].length);
  }

  return result;
}

const styles: Record<string, React.CSSProperties> = {
  mention: {
    background: "#e8f5fa",
    color: "#1264a3",
    padding: "0 2px",
    borderRadius: "3px",
    fontWeight: 500,
  },
  channel: {
    background: "#e8f5fa",
    color: "#1264a3",
    padding: "0 2px",
    borderRadius: "3px",
  },
  link: {
    color: "#1264a3",
    textDecoration: "none",
  },
  emoji: {
    width: "1.2em",
    height: "1.2em",
    verticalAlign: "middle",
  },
  code: {
    background: "#f4f4f4",
    padding: "2px 4px",
    borderRadius: "3px",
    fontFamily: "monospace",
    fontSize: "0.9em",
  },
};

import type { EmojiMap } from "../api";
import { resolveEmoji } from "../utils/emoji";

interface Props {
  name: string;
  emojiMap: EmojiMap;
  size?: number;
}

export default function EmojiDisplay({ name, emojiMap, size = 18 }: Props) {
  const result = resolveEmoji(name, emojiMap);
  const shortcode = `:${name}:`;

  switch (result.type) {
    case "image":
      return (
        <img
          src={result.url}
          alt={result.alt}
          title={shortcode}
          style={{
            width: `${size}px`,
            height: `${size}px`,
            verticalAlign: "middle",
          }}
          loading="lazy"
        />
      );
    case "unicode":
      return <span title={shortcode} style={{ fontSize: `${size - 4}px`, cursor: "default" }}>{result.char}</span>;
    case "text":
      return <span title={shortcode} style={{ fontSize: `${size - 4}px`, cursor: "default" }}>{result.text}</span>;
  }
}

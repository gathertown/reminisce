import type { EmojiMap } from "../api";
import { resolveEmoji } from "../utils/emoji";

interface Props {
  name: string;
  emojiMap: EmojiMap;
  size?: number;
}

export default function EmojiDisplay({ name, emojiMap, size = 18 }: Props) {
  const result = resolveEmoji(name, emojiMap);

  switch (result.type) {
    case "image":
      return (
        <img
          src={result.url}
          alt={result.alt}
          style={{
            width: `${size}px`,
            height: `${size}px`,
            verticalAlign: "middle",
          }}
          loading="lazy"
        />
      );
    case "unicode":
      return <span style={{ fontSize: `${size - 4}px` }}>{result.char}</span>;
    case "text":
      return <span style={{ fontSize: `${size - 4}px` }}>{result.text}</span>;
  }
}

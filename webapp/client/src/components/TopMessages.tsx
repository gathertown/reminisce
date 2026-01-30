import React, { useState, useEffect, useRef } from "react";
import { fetchTopMessages, fetchEmoji, type TopMessage, type EmojiMap, type UsersMap, type SortBy } from "../api";
import SlackMessage from "./SlackMessage";
import EmojiDisplay from "./EmojiDisplay";
import { getSlackMessageUrl } from "../company";

const MAX_MESSAGE_HEIGHT = 150;

interface MessageCardProps {
  msg: TopMessage;
  users: UsersMap;
  emojiMap: EmojiMap;
  onNavigate: () => void;
}

function MessageCard({ msg, users, emojiMap, onNavigate }: MessageCardProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isHovered, setIsHovered] = useState(false);

  useEffect(() => {
    if (contentRef.current) {
      setIsOverflowing(contentRef.current.scrollHeight > MAX_MESSAGE_HEIGHT);
    }
  }, [msg.text]);

  const handleClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.tagName === "A" || target.closest("a")) {
      return;
    }

    if (isOverflowing && !isExpanded) {
      e.stopPropagation();
      setIsExpanded(true);
    } else {
      onNavigate();
    }
  };

  const showGradient = isOverflowing && !isExpanded;
  const isClickable = !isOverflowing || isExpanded;

  return (
    <div
      style={styles.message}
      className={isClickable ? "slack-message-card" : ""}
      onClick={handleClick}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <div style={styles.messageHeader}>
        <img
          src={msg.image_url || "https://ca.slack-edge.com/T017NA5LEV9-USLACKBOT-sv41d8cd98f0-48"}
          alt=""
          style={styles.avatar}
          onError={(e) => {
            (e.target as HTMLImageElement).src =
              "https://ca.slack-edge.com/T017NA5LEV9-USLACKBOT-sv41d8cd98f0-48";
          }}
        />
        <div style={styles.userInfo}>
          <span style={styles.userName}>
            {msg.display_name || msg.real_name || "Unknown"}
          </span>
          <span style={styles.channel}>#{msg.channel_id}</span>
        </div>
      </div>
      <div
        style={{
          ...styles.messageTextWrapper,
          maxHeight: isExpanded ? "none" : `${MAX_MESSAGE_HEIGHT}px`,
        }}
      >
        <div ref={contentRef} style={styles.messageText}>
          <SlackMessage text={msg.text || ""} users={users} emojiMap={emojiMap} />
        </div>
        {showGradient && (
          <div style={{
            ...styles.gradientOverlay,
            background: isHovered
              ? "linear-gradient(transparent 0%, rgba(255,255,255,0.95) 70%, #fff 100%)"
              : "linear-gradient(transparent 0%, rgba(255,255,255,0.8) 60%, #fff 100%)",
          }} />
        )}
      </div>
      {(msg.reactions.length > 0 || msg.reply_count > 0) && (
        <div style={styles.reactions}>
          {msg.reply_count > 0 && (
            <span style={styles.replyCount}>
              {msg.reply_count} {msg.reply_count === 1 ? "reply" : "replies"}
            </span>
          )}
          {msg.reactions.slice(0, 8).map((r) => (
            <span key={r.emoji} style={styles.reaction}>
              <EmojiDisplay name={r.emoji} emojiMap={emojiMap} />
              <span style={styles.reactionCount}>{r.count}</span>
            </span>
          ))}
          {msg.reactions.length > 8 && (
            <span style={styles.moreReactions}>
              +{msg.reactions.length - 8} more
            </span>
          )}
        </div>
      )}
    </div>
  );
}

interface Props {
  periodId: number;
  fullWidth?: boolean;
  prefetchedData?: { messages: TopMessage[]; users: UsersMap };
}



export default function TopMessages({ periodId, fullWidth = false, prefetchedData }: Props) {
  const [messages, setMessages] = useState<TopMessage[]>(prefetchedData?.messages || []);
  const [users, setUsers] = useState<UsersMap>(prefetchedData?.users || {});
  const [emojiMap, setEmojiMap] = useState<EmojiMap>({});
  const [loading, setLoading] = useState(!prefetchedData);
  const [hasLoaded, setHasLoaded] = useState(!!prefetchedData);
  const [sortBy, setSortBy] = useState<SortBy>("reactions");
  const [isWideScreen, setIsWideScreen] = useState(window.innerWidth >= 900);

  useEffect(() => {
    const handleResize = () => setIsWideScreen(window.innerWidth >= 900);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // Reset state when prefetched data changes (new period loaded)
  useEffect(() => {
    if (prefetchedData) {
      setMessages(prefetchedData.messages);
      setUsers(prefetchedData.users);
      setHasLoaded(true);
      setLoading(false);
      setSortBy("reactions"); // Reset to default sort
    }
  }, [prefetchedData]);

  // Fetch emoji map once
  useEffect(() => {
    fetchEmoji().then(setEmojiMap);
  }, []);

  // Fetch messages when sort changes (or if no prefetched data)
  useEffect(() => {
    // Skip if we have prefetched data and sort is still default
    if (prefetchedData && sortBy === "reactions") return;
    
    setLoading(true);
    fetchTopMessages(periodId, 5, sortBy)
      .then((response) => {
        setMessages(response.messages);
        setUsers(response.users);
        setHasLoaded(true);
      })
      .catch(() => setMessages([]))
      .finally(() => setLoading(false));
  }, [periodId, sortBy, prefetchedData]);

  // Initial loading state
  if (!hasLoaded && loading) {
    return <div style={styles.loading}>Loading top messages...</div>;
  }

  // No messages to show
  if (!loading && messages.length === 0) {
    return null;
  }

  return (
    <div style={{ ...styles.container, ...(fullWidth ? styles.containerFullWidth : {}) }}>
      <div style={styles.header}>
        <h3 style={styles.title}>Top Messages</h3>
        <div style={styles.sortToggle}>
          <button
            style={sortBy === "reactions" ? styles.sortButtonActive : styles.sortButton}
            onClick={() => setSortBy("reactions")}
          >
            Reactions
          </button>
          <button
            style={sortBy === "replies" ? styles.sortButtonActive : styles.sortButton}
            onClick={() => setSortBy("replies")}
          >
            Replies
          </button>
        </div>
      </div>
      <div style={{
        ...styles.messageList,
        ...(isWideScreen ? styles.messageListWide : {}),
        opacity: loading ? 0.5 : 1
      }}>
        {messages.map((msg) => (
          <MessageCard
            key={msg.id}
            msg={msg}
            users={users}
            emojiMap={emojiMap}
            onNavigate={() => window.open(getSlackMessageUrl(msg.channel_id, msg.ts), "_blank")}
          />
        ))}
      </div>
    </div>
  );
}

const styles: { [key: string]: React.CSSProperties } = {
  container: {
    marginBottom: "32px",
    padding: "24px",
    background: "#fafafa",
    borderRadius: "8px",
    border: "1px solid #e0e0e0",
  },
  containerFullWidth: {
    marginLeft: "24px",
    marginRight: "8px",
    padding: "24px",
  },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: "16px",
  },
  title: {
    fontSize: "12px",
    fontWeight: 600,
    fontFamily: '"Inter", sans-serif',
    color: "#666",
    margin: 0,
    textTransform: "uppercase",
    letterSpacing: "0.5px",
  },
  sortToggle: {
    display: "flex",
    gap: "4px",
  },
  sortButton: {
    padding: "4px 10px",
    fontSize: "12px",
    fontFamily: '"Inter", sans-serif',
    background: "#fff",
    color: "#666",
    border: "1px solid #ddd",
    borderRadius: "4px",
    cursor: "pointer",
  },
  sortButtonActive: {
    padding: "4px 10px",
    fontSize: "12px",
    fontFamily: '"Inter", sans-serif',
    background: "#272DCE",
    color: "#fff",
    border: "1px solid #272DCE",
    borderRadius: "4px",
    cursor: "pointer",
  },
  loading: {
    padding: "24px",
    color: "#888",
    fontStyle: "italic",
    textAlign: "center",
  },
  messageList: {
    display: "flex",
    flexDirection: "column",
  },
  messageListWide: {
    display: "block",
    columnCount: 2,
    columnGap: "16px",
  },
  message: {
    background: "#fff",
    borderRadius: "6px",
    padding: "16px",
    border: "1px solid #e8e8e8",
    breakInside: "avoid" as const,
    marginBottom: "16px",
    cursor: "pointer",
  },
  messageHeader: {
    display: "flex",
    alignItems: "center",
    gap: "12px",
    marginBottom: "8px",
  },
  avatar: {
    width: "36px",
    height: "36px",
    borderRadius: "4px",
    flexShrink: 0,
  },
  userInfo: {
    display: "flex",
    flexDirection: "column",
  },
  userName: {
    fontWeight: 600,
    fontSize: "14px",
    color: "#1a1a1a",
  },
  channel: {
    fontSize: "12px",
    color: "#888",
  },
  messageTextWrapper: {
    position: "relative" as const,
    maxHeight: `${MAX_MESSAGE_HEIGHT}px`,
    overflow: "hidden",
  },
  messageText: {
    fontSize: "14px",
    lineHeight: "1.5",
    color: "#333",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  gradientOverlay: {
    position: "absolute" as const,
    bottom: 0,
    left: 0,
    right: 0,
    height: "50px",
    pointerEvents: "none" as const,
    transition: "background 0.2s ease",
  },
  reactions: {
    display: "flex",
    flexWrap: "wrap",
    gap: "6px",
    marginTop: "12px",
  },
  reaction: {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
    background: "#f0f0f0",
    borderRadius: "12px",
    padding: "4px 8px",
    fontSize: "13px",
  },
  emoji: {
    fontSize: "14px",
  },
  emojiImg: {
    width: "18px",
    height: "18px",
    verticalAlign: "middle",
  },
  reactionCount: {
    fontSize: "12px",
    color: "#666",
    fontWeight: 500,
  },
  moreReactions: {
    fontSize: "12px",
    color: "#888",
    padding: "4px 8px",
  },
  replyCount: {
    fontSize: "12px",
    color: "#1264a3",
    fontWeight: 500,
    padding: "4px 8px",
    background: "#f0f0f0",
    borderRadius: "12px",
  },
};

import React, { useState, useEffect, useRef } from "react";
import type { EmojiMap, UsersMap, FileRecord } from "../api";
import { getImageProxyUrl } from "../api";
import SlackMessage from "./SlackMessage";
import EmojiDisplay from "./EmojiDisplay";
import "../markdown.css";

const MAX_MESSAGE_HEIGHT = 150;

export interface MessageCardData {
  text: string;
  display_name?: string | null;
  real_name?: string | null;
  image_url?: string | null;
  channel_id?: string | null;
  date?: string | null;
  reactions?: Array<{ emoji: string; count: number }>;
  reply_count?: number;
  files?: FileRecord[];
}

interface Props {
  msg: MessageCardData;
  users: UsersMap;
  emojiMap: EmojiMap;
  onNavigate: () => void;
  compact?: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  maxExpandedHeight?: number | "none";
  messageId?: number;
  onImageClick?: (fileIndex: number) => void;
}

export default function MessageCard({ msg, users, emojiMap, onNavigate, compact = false, expanded, onExpandedChange, maxExpandedHeight = "none", messageId, onImageClick }: Props) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [internalExpanded, setInternalExpanded] = useState(false);
  const isExpanded = expanded ?? internalExpanded;
  const [isHovered, setIsHovered] = useState(false);
  const [justExpanded, setJustExpanded] = useState(false);

  const maxHeight = compact ? 100 : MAX_MESSAGE_HEIGHT;

  useEffect(() => {
    if (contentRef.current) {
      setIsOverflowing(contentRef.current.scrollHeight > maxHeight);
    }
  }, [msg.text, maxHeight]);

  const handleClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.tagName === "A" || target.closest("a")) {
      return;
    }

    if (isOverflowing && !isExpanded) {
      e.stopPropagation();
      setInternalExpanded(true);
      onExpandedChange?.(true);
      setJustExpanded(true);
    } else if (!justExpanded) {
      onNavigate();
    }
  };

  const showGradient = isOverflowing && !isExpanded;
  const isExpandable = isOverflowing && !isExpanded;
  const isClickable = (!isOverflowing || isExpanded) && !justExpanded;
  const reactions = msg.reactions || [];
  const files = msg.files || [];

  const getClassName = () => {
    if (isClickable) return "slack-message-card";
    if (isExpandable) return "slack-message-card-expandable";
    return "";
  };

  return (
    <div style={styles.wrapper} data-message-id={messageId}>
      <div
        style={{ ...styles.message, position: "relative" as const, cursor: isClickable || isExpandable ? "pointer" : "default" }}
        className={getClassName()}
        onClick={handleClick}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => { setIsHovered(false); setJustExpanded(false); }}
      >
        {isClickable && isHovered && (
          <div style={styles.clickToOpenLabel}>Open in Slack</div>
        )}
        {isExpandable && isHovered && (
          <div style={styles.expandLabel}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 3 21 3 21 9" />
              <polyline points="9 21 3 21 3 15" />
              <line x1="21" y1="3" x2="14" y2="10" />
              <line x1="3" y1="21" x2="10" y2="14" />
            </svg>
          </div>
        )}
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
            <span style={styles.metaRow}>
              {msg.channel_id && <span style={styles.channel}>#{msg.channel_id}</span>}
              {msg.date && <span style={styles.date}>{new Date(msg.date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span>}
            </span>
          </div>
        </div>
        <div
          style={{
            ...styles.messageTextWrapper,
            maxHeight: isExpanded ? (maxExpandedHeight === "none" ? "none" : `${maxExpandedHeight}px`) : `${maxHeight}px`,
            overflowY: isExpanded && maxExpandedHeight !== "none" ? "auto" : "hidden",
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
        {(reactions.length > 0 || (msg.reply_count != null && msg.reply_count > 0)) && (
          <div style={styles.reactions}>
            {msg.reply_count != null && msg.reply_count > 0 && (
              <span style={styles.replyCount}>
                {msg.reply_count} {msg.reply_count === 1 ? "reply" : "replies"}
              </span>
            )}
            {reactions.slice(0, 8).map((r) => (
              <span key={r.emoji} style={styles.reaction}>
                <EmojiDisplay name={r.emoji} emojiMap={emojiMap} />
                <span style={styles.reactionCount}>{r.count}</span>
              </span>
            ))}
            {reactions.length > 8 && (
              <span style={styles.moreReactions}>
                +{reactions.length - 8} more
              </span>
            )}
          </div>
        )}
      </div>
      {files.length > 0 && (
        <div style={styles.imageCarousel}>
          {files.map((file, index) => (
            <img
              key={file.id}
              src={getImageProxyUrl(file.url_private)}
              alt={file.name || "Image"}
              style={styles.carouselImage}
              className="carousel-image"
              onClick={() => onImageClick?.(index)}
              onError={(e) => {
                (e.target as HTMLImageElement).style.display = "none";
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

const styles: { [key: string]: React.CSSProperties } = {
  wrapper: {
    marginBottom: "16px",
    breakInside: "avoid" as const,
    border: "1px solid #e8e8e8",
    borderRadius: "6px",
    overflow: "hidden",
    padding: "8px",
    background: "#fff",
  },
  message: {
    background: "#fff",
    padding: "16px",
    border: "1px solid #e8e8e8",
    borderRadius: "6px",
    cursor: "pointer",
  },
  clickToOpenLabel: {
    position: "absolute",
    top: "8px",
    right: "8px",
    background: "rgba(39, 45, 206, 0.9)",
    color: "#fff",
    padding: "4px 10px",
    borderRadius: "3px",
    fontSize: "11px",
    fontFamily: '"Inter", sans-serif',
    fontWeight: 500,
    pointerEvents: "none",
    zIndex: 10,
  },
  expandLabel: {
    position: "absolute",
    top: "8px",
    right: "8px",
    background: "rgba(102, 102, 102, 0.9)",
    color: "#fff",
    padding: "4px",
    borderRadius: "3px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    pointerEvents: "none",
    zIndex: 10,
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
  metaRow: {
    display: "flex",
    gap: "8px",
    alignItems: "center",
  },
  channel: {
    fontSize: "12px",
    color: "#888",
  },
  date: {
    fontSize: "12px",
    color: "#888",
  },
  messageTextWrapper: {
    position: "relative" as const,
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
  imageCarousel: {
    display: "flex",
    overflowX: "auto",
    scrollbarWidth: "none",
    msOverflowStyle: "none",
    marginTop: "8px",
  },
  carouselImage: {
    height: "120px",
    flexShrink: 0,
    objectFit: "cover",
    cursor: "pointer",
  },
};

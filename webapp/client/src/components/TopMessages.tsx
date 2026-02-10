import React, { useState, useEffect, useRef } from "react";
import { fetchTopMessages, fetchEmoji, type TopMessage, type EmojiMap, type UsersMap, type SortBy } from "../api";
import { getSlackMessageUrl } from "../company";
import MessageCard from "./MessageCard";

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
  const [expandedMessageId, setExpandedMessageId] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleResize = () => setIsWideScreen(window.innerWidth >= 900);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // Collapse expanded message when clicking outside the expanded card
  useEffect(() => {
    if (expandedMessageId === null) return;
    
    const handleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      // Check if click is inside the expanded message card
      const expandedCard = containerRef.current?.querySelector(`[data-message-id="${expandedMessageId}"]`);
      if (expandedCard && !expandedCard.contains(target)) {
        setExpandedMessageId(null);
      }
    };
    
    document.addEventListener("click", handleClick, true);
    return () => document.removeEventListener("click", handleClick, true);
  }, [expandedMessageId]);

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
    // Use prefetched data for default reactions sort
    if (prefetchedData && sortBy === "reactions") {
      setMessages(prefetchedData.messages);
      setUsers(prefetchedData.users);
      return;
    }
    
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
    <div ref={containerRef} style={{ ...styles.container, ...(fullWidth ? styles.containerFullWidth : {}), ...(!isWideScreen ? { marginLeft: "8px", marginRight: "8px" } : {}) }}>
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
          <button
            style={sortBy === "laughs" ? styles.sortButtonActive : styles.sortButton}
            onClick={() => setSortBy("laughs")}
          >
            Laughs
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
            expanded={expandedMessageId === msg.id}
            onExpandedChange={(expanded) => setExpandedMessageId(expanded ? msg.id : null)}
            messageId={msg.id}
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
};

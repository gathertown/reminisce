import React, { useState, useEffect, useCallback, useRef } from "react";
import { searchMessages, fetchEmoji, type TopMessage, type EmojiMap, type UsersMap, type SortBy } from "./api";
import SlackMessage from "./components/SlackMessage";
import EmojiDisplay from "./components/EmojiDisplay";
import "./markdown.css";

const PAGE_SIZE = 30;

function getSlackMessageUrl(channelId: string, ts: string): string {
  const tsWithoutDot = ts.replace(".", "");
  return `https://gather-town.slack.com/archives/${channelId}/p${tsWithoutDot}`;
}

export default function SearchPage() {
  const [query, setQuery] = useState("");
  const [searchedQuery, setSearchedQuery] = useState("");
  const [messages, setMessages] = useState<TopMessage[]>([]);
  const [users, setUsers] = useState<UsersMap>({});
  const [emojiMap, setEmojiMap] = useState<EmojiMap>({});
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [titleText, setTitleText] = useState("Reminisce");
  const [sortBy, setSortBy] = useState<SortBy>("reactions");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const mainRef = useRef<HTMLElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();

  // Load emoji on mount
  useEffect(() => {
    fetchEmoji().then(setEmojiMap);
  }, []);

  // Debounced search on query or filter change
  useEffect(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    debounceRef.current = setTimeout(() => {
      handleSearch(query, sortBy, fromDate, toDate);
    }, 300);
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, [query, fromDate, toDate]);

  const handleSearch = useCallback(async (
    searchQuery: string,
    sort: SortBy = sortBy,
    from: string = fromDate,
    to: string = toDate
  ) => {
    if (!searchQuery.trim()) {
      setMessages([]);
      setTotal(0);
      setSearchedQuery("");
      return;
    }

    setLoading(true);
    setSearchedQuery(searchQuery);
    try {
      const response = await searchMessages(searchQuery, {
        limit: PAGE_SIZE,
        offset: 0,
        sortBy: sort,
        fromDate: from || undefined,
        toDate: to || undefined,
      });
      setMessages(response.messages);
      setUsers(response.users);
      setTotal(response.total);
    } catch (e) {
      setMessages([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [sortBy, fromDate, toDate]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !searchedQuery || messages.length >= total) return;

    setLoadingMore(true);
    try {
      const response = await searchMessages(searchedQuery, {
        limit: PAGE_SIZE,
        offset: messages.length,
        sortBy,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      });
      setMessages((prev) => [...prev, ...response.messages]);
      // Merge new users into existing users map
      setUsers((prev) => ({ ...prev, ...response.users }));
    } catch (e) {
      // Silently fail on load more
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, searchedQuery, messages.length, total, sortBy, fromDate, toDate]);

  const handleSortChange = (newSort: SortBy) => {
    setSortBy(newSort);
    if (searchedQuery) {
      handleSearch(searchedQuery, newSort, fromDate, toDate);
    }
  };

  // Animate title on scroll and infinite scroll detection (combined for efficiency)
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;

    const fullTitle = "Reminisce";
    const scrollThreshold = 60;

    const handleScroll = () => {
      const { scrollTop, scrollHeight, clientHeight } = main;

      // Title animation
      const titleProgress = Math.min(scrollTop / scrollThreshold, 1);
      const lettersToRemove = Math.floor(titleProgress * (fullTitle.length - 1));
      const newTitle = fullTitle.slice(0, fullTitle.length - lettersToRemove);
      setTitleText(newTitle);

      // Infinite scroll - load more when within 200px of bottom
      if (scrollHeight - scrollTop - clientHeight < 200) {
        loadMore();
      }
    };

    main.addEventListener("scroll", handleScroll);
    return () => main.removeEventListener("scroll", handleScroll);
  }, [loadMore]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // Clear debounce and search immediately
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    handleSearch(query);
  };

  const handleMessageClick = useCallback((e: React.MouseEvent, msg: TopMessage) => {
    const target = e.target as HTMLElement;
    if (target.tagName === "A" || target.closest("a")) {
      return;
    }
    window.open(getSlackMessageUrl(msg.channel_id, msg.ts), "_blank");
  }, []);

  return (
    <div style={styles.container}>
      <div style={styles.content}>
        <main ref={mainRef} style={styles.main} className="main-scrollbar">
          <header style={styles.header}>
            <a href="/" style={styles.titleLink}>
              <h1 style={styles.title}>{titleText}</h1>
            </a>
          </header>
          <div style={styles.searchContainer}>
            <form onSubmit={handleSubmit} style={styles.searchForm}>
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search messages..."
                style={styles.searchInput}
                autoFocus
              />
            </form>
            <div style={styles.dateFilters}>
              <label style={styles.dateLabel}>
                From
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  style={styles.dateInput}
                />
              </label>
              <label style={styles.dateLabel}>
                To
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  style={styles.dateInput}
                />
              </label>
              {(fromDate || toDate) && (
                <button
                  type="button"
                  onClick={() => { setFromDate(""); setToDate(""); }}
                  style={styles.clearDates}
                >
                  Clear
                </button>
              )}
            </div>

            {loading && <p style={styles.loading}>Searching...</p>}

            {!loading && messages.length > 0 && (
              <div style={styles.results}>
                <div style={styles.resultsHeader}>
                  <p style={styles.resultCount}>
                    {total} result{total !== 1 ? "s" : ""} found
                  </p>
                  <div style={styles.sortToggle}>
                    <span style={styles.sortLabel}>Sort by:</span>
                    <button
                      style={sortBy === "reactions" ? styles.sortButtonActive : styles.sortButton}
                      onClick={() => handleSortChange("reactions")}
                    >
                      Reactions
                    </button>
                    <button
                      style={sortBy === "replies" ? styles.sortButtonActive : styles.sortButton}
                      onClick={() => handleSortChange("replies")}
                    >
                      Replies
                    </button>
                  </div>
                </div>
                <div style={styles.messageList}>
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      style={styles.message}
                      className="slack-message-card"
                      onClick={(e) => handleMessageClick(e, msg)}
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
                        <span style={styles.date}>{msg.date}</span>
                      </div>
                      <div style={styles.messageText}>
                        <SlackMessage text={msg.text || ""} users={users} emojiMap={emojiMap} />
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
                  ))}
                  {loadingMore && (
                    <p style={styles.loadingMore}>Loading more...</p>
                  )}
                  {!loadingMore && messages.length < total && (
                    <p style={styles.moreAvailable}>
                      Showing {messages.length} of {total} results
                    </p>
                  )}
                </div>
              </div>
            )}

            {!loading && searchedQuery && messages.length === 0 && (
              <p style={styles.noResults}>No messages found for "{searchedQuery}"</p>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

const styles: { [key: string]: React.CSSProperties } = {
  container: {
    height: "100vh",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  content: {
    display: "flex",
    flex: 1,
    overflow: "hidden",
    minHeight: 0,
  },
  main: {
    flex: 1,
    overflowY: "auto",
    overflowX: "hidden",
    padding: "0 32px 48px 0",
    background: "#fff",
    minHeight: 0,
    scrollbarWidth: "none",
    msOverflowStyle: "none",
  },
  header: {
    padding: "15px 20px 12px 15px",
    background: "transparent",
    position: "sticky",
    top: 0,
    zIndex: 1,
  },
  titleLink: {
    textDecoration: "none",
  },
  title: {
    fontSize: "42px",
    fontWeight: 400,
    fontFamily: '"Sacramento", cursive',
    color: "#272DCE",
    margin: 0,
    lineHeight: 1,
  },
  searchContainer: {
    maxWidth: "720px",
    margin: "0 auto",
    paddingLeft: "75px",
    paddingTop: "30px",
  },
  searchForm: {
    display: "flex",
    gap: "12px",
    marginBottom: "12px",
  },
  searchInput: {
    flex: 1,
    padding: "12px 16px",
    fontSize: "16px",
    border: "1px solid #e0e0e0",
    borderRadius: "6px",
    outline: "none",
    fontFamily: '"Inter", sans-serif',
  },
  dateFilters: {
    display: "flex",
    alignItems: "center",
    gap: "16px",
    marginBottom: "24px",
  },
  dateLabel: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    fontSize: "13px",
    color: "#666",
    fontFamily: '"Inter", sans-serif',
  },
  dateInput: {
    padding: "6px 10px",
    fontSize: "13px",
    border: "1px solid #e0e0e0",
    borderRadius: "4px",
    fontFamily: '"Inter", sans-serif',
  },
  clearDates: {
    padding: "6px 12px",
    fontSize: "13px",
    fontFamily: '"Inter", sans-serif',
    background: "transparent",
    color: "#666",
    border: "1px solid #ddd",
    borderRadius: "4px",
    cursor: "pointer",
  },
  loading: {
    color: "#888",
    fontStyle: "italic",
  },
  results: {},
  resultsHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: "16px",
  },
  resultCount: {
    fontSize: "14px",
    color: "#666",
    margin: 0,
  },
  sortToggle: {
    display: "flex",
    alignItems: "center",
    gap: "6px",
  },
  sortLabel: {
    fontSize: "12px",
    color: "#888",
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
  noResults: {
    color: "#888",
    fontStyle: "italic",
  },
  messageList: {
    display: "flex",
    flexDirection: "column",
    gap: "16px",
  },
  message: {
    background: "#fff",
    borderRadius: "6px",
    padding: "16px",
    border: "1px solid #e8e8e8",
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
    flex: 1,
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
  date: {
    fontSize: "12px",
    color: "#888",
  },
  messageText: {
    fontSize: "14px",
    lineHeight: "1.5",
    color: "#333",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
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
  loadingMore: {
    textAlign: "center",
    color: "#888",
    fontStyle: "italic",
    padding: "16px 0",
  },
  moreAvailable: {
    textAlign: "center",
    color: "#aaa",
    fontSize: "13px",
    padding: "16px 0",
  },
};

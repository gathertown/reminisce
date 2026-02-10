import React, { useState, useEffect, useCallback, useRef } from "react";
import { searchMessages, fetchEmoji, getImageProxyUrl, type TopMessage, type EmojiMap, type UsersMap, type SortBy, type FileRecord } from "./api";
import MessageCard from "./components/MessageCard";
import { getSlackMessageUrl } from "./company";
import "./markdown.css";

const PAGE_SIZE = 30;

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
  const [expandedMessageId, setExpandedMessageId] = useState<number | null>(null);
  const [lightboxFiles, setLightboxFiles] = useState<FileRecord[] | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState(0);
  const [isNarrowScreen, setIsNarrowScreen] = useState(window.innerWidth < 900);
  const mainRef = useRef<HTMLElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();
  const sortByRef = useRef(sortBy);

  useEffect(() => {
    const handleResize = () => setIsNarrowScreen(window.innerWidth < 900);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // Load emoji on mount
  useEffect(() => {
    fetchEmoji().then(setEmojiMap);
  }, []);

  // Collapse expanded message when clicking outside
  useEffect(() => {
    if (expandedMessageId === null) return;

    const handleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const expandedCard = mainRef.current?.querySelector(`[data-message-id="${expandedMessageId}"]`);
      if (expandedCard && !expandedCard.contains(target)) {
        setExpandedMessageId(null);
      }
    };

    document.addEventListener("click", handleClick, true);
    return () => document.removeEventListener("click", handleClick, true);
  }, [expandedMessageId]);

  // Keep sortByRef in sync
  useEffect(() => {
    sortByRef.current = sortBy;
  }, [sortBy]);

  // Debounced search on query or filter change
  useEffect(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    debounceRef.current = setTimeout(() => {
      handleSearch(query, sortByRef.current, fromDate, toDate);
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
    setLoading(true);
    setSearchedQuery(searchQuery || (from || to ? `${from || ""}${from && to ? " to " : ""}${to || ""}` : "all"));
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
    if (loadingMore || messages.length >= total) return;

    setLoadingMore(true);
    try {
      const response = await searchMessages(query, {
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
  }, [loadingMore, query, messages.length, total, sortBy, fromDate, toDate]);

  const handleSortChange = (newSort: SortBy) => {
    setSortBy(newSort);
    handleSearch(query, newSort, fromDate, toDate);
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

  const handleNavigate = useCallback((msg: TopMessage) => {
    window.open(getSlackMessageUrl(msg.channel_id, msg.ts), "_blank");
  }, []);

  const closeLightbox = useCallback(() => {
    setLightboxFiles(null);
    setLightboxIndex(0);
  }, []);

  // Lightbox keyboard navigation
  useEffect(() => {
    if (!lightboxFiles) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeLightbox();
      } else if (e.key === "ArrowLeft" && lightboxIndex > 0) {
        setLightboxIndex(lightboxIndex - 1);
      } else if (e.key === "ArrowRight" && lightboxIndex < lightboxFiles.length - 1) {
        setLightboxIndex(lightboxIndex + 1);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [lightboxFiles, lightboxIndex, closeLightbox]);

  return (
    <div style={styles.container}>
      <div style={styles.content}>
        <main ref={mainRef} style={{
          ...styles.main,
          ...(isNarrowScreen ? { padding: 0 } : {}),
        }} className="main-scrollbar">
          <header style={styles.header}>
            <a href="/" style={styles.titleLink}>
              <h1 style={styles.title}>{titleText}</h1>
            </a>
          </header>
          <div style={{ ...styles.searchContainer, ...(isNarrowScreen ? { paddingLeft: "32px", paddingRight: "32px" } : {}) }}>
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
            <div style={{ ...styles.dateFilters, ...(isNarrowScreen ? { gap: "8px", marginBottom: "8px" } : {}) }}>
              <label style={{ ...styles.dateLabel, ...(isNarrowScreen ? { fontSize: "12px" } : {}) }}>
                From
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  style={{ ...styles.dateInput, ...(isNarrowScreen ? { padding: "4px 4px", fontSize: "12px", width: "110px" } : {}) }}
                />
              </label>
              <label style={{ ...styles.dateLabel, ...(isNarrowScreen ? { fontSize: "12px" } : {}) }}>
                To
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  style={{ ...styles.dateInput, ...(isNarrowScreen ? { padding: "4px 4px", fontSize: "12px", width: "110px" } : {}) }}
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
                <div style={{ ...styles.resultsHeader, ...(isNarrowScreen ? { flexDirection: "column-reverse" as const, alignItems: "flex-start", gap: "16px" } : {}) }}>
                  <p style={styles.resultCount}>
                    {total > 100000 ? "More than 100,000" : total.toLocaleString()} result{total !== 1 ? "s" : ""} found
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
                    <button
                      style={sortBy === "laughs" ? styles.sortButtonActive : styles.sortButton}
                      onClick={() => handleSortChange("laughs")}
                    >
                      Laughs
                    </button>
                  </div>
                </div>
                <div style={styles.messageList}>
                  {messages.map((msg) => (
                    <MessageCard
                      key={msg.id}
                      msg={msg}
                      users={users}
                      emojiMap={emojiMap}
                      onNavigate={() => handleNavigate(msg)}
                      expanded={expandedMessageId === msg.id}
                      onExpandedChange={(expanded) => setExpandedMessageId(expanded ? msg.id : null)}
                      messageId={msg.id}
                      onImageClick={(index) => {
                        if (msg.files && msg.files.length > 0) {
                          setLightboxFiles(msg.files);
                          setLightboxIndex(index);
                        }
                      }}
                    />
                  ))}
                  {loadingMore && (
                    <p style={styles.loadingMore}>Loading more...</p>
                  )}
                  {!loadingMore && messages.length < total && (
                    <p style={styles.moreAvailable}>
                      Showing {messages.length.toLocaleString()} of {total > 100000 ? "100,000+" : total.toLocaleString()} results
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
      {lightboxFiles && lightboxFiles.length > 0 && (
        <div style={styles.lightbox} onClick={closeLightbox}>
          {lightboxIndex > 0 && (
            <button
              style={styles.chevronLeft}
              onClick={(e) => { e.stopPropagation(); setLightboxIndex(lightboxIndex - 1); }}
            >
              ‹
            </button>
          )}
          <img
            src={getImageProxyUrl(lightboxFiles[lightboxIndex].url_private)}
            alt={lightboxFiles[lightboxIndex].name || "Image"}
            style={styles.lightboxImage}
            onClick={(e) => e.stopPropagation()}
          />
          {lightboxIndex < lightboxFiles.length - 1 && (
            <button
              style={styles.chevronRight}
              onClick={(e) => { e.stopPropagation(); setLightboxIndex(lightboxIndex + 1); }}
            >
              ›
            </button>
          )}
          {lightboxFiles.length > 1 && (
            <span style={styles.imageCounter}>
              {lightboxIndex + 1}/{lightboxFiles.length}
            </span>
          )}
          <button style={styles.lightboxClose} onClick={closeLightbox}>
            ✕
          </button>
        </div>
      )}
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
    color: "#666",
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
  lightbox: {
    position: "fixed",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    background: "rgba(0, 0, 0, 0.95)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1000,
  },
  lightboxImage: {
    maxWidth: "90vw",
    maxHeight: "90vh",
    objectFit: "contain",
  },
  lightboxClose: {
    position: "absolute",
    top: "24px",
    right: "24px",
    background: "none",
    border: "none",
    fontSize: "32px",
    color: "#fff",
    cursor: "pointer",
  },
  chevronLeft: {
    position: "absolute",
    left: "24px",
    top: "50%",
    transform: "translateY(-50%)",
    background: "rgba(255, 255, 255, 0.2)",
    border: "none",
    fontSize: "48px",
    color: "#fff",
    cursor: "pointer",
    padding: "8px 16px",
    borderRadius: "4px",
    lineHeight: 1,
  },
  chevronRight: {
    position: "absolute",
    right: "24px",
    top: "50%",
    transform: "translateY(-50%)",
    background: "rgba(255, 255, 255, 0.2)",
    border: "none",
    fontSize: "48px",
    color: "#fff",
    cursor: "pointer",
    padding: "8px 16px",
    borderRadius: "4px",
    lineHeight: 1,
  },
  imageCounter: {
    position: "absolute",
    bottom: "24px",
    right: "24px",
    color: "#fff",
    fontSize: "14px",
    opacity: 0.7,
  },
};

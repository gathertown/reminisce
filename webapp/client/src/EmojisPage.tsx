import React, { useState, useEffect, useRef } from "react";
import { fetchUserEmojiStats, fetchEmoji, type UserEmojiStats, type EmojiMap } from "./api";
import EmojiDisplay from "./components/EmojiDisplay";
import "./markdown.css";

export default function EmojisPage() {
  const [users, setUsers] = useState<UserEmojiStats[]>([]);
  const [emojiMap, setEmojiMap] = useState<EmojiMap>({});
  const [loading, setLoading] = useState(true);
  const [titleText, setTitleText] = useState("Reminisce");
  const [filter, setFilter] = useState("");
  const [customOnly, setCustomOnly] = useState(false);
  const mainRef = useRef<HTMLElement>(null);

  const filteredUsers = users
    .filter((u) => !filter || u.name.toLowerCase().includes(filter.toLowerCase()))
    .map((u) => {
      if (!customOnly) return u;
      const customEmoji = u.top_emoji.filter((e) => emojiMap[e.emoji]);
      return { ...u, top_emoji: customEmoji };
    })
    .filter((u) => u.top_emoji.length > 0);

  useEffect(() => {
    Promise.all([fetchUserEmojiStats(), fetchEmoji()])
      .then(([stats, emoji]) => {
        setUsers(stats);
        setEmojiMap(emoji);
      })
      .catch(() => setUsers([]))
      .finally(() => setLoading(false));
  }, []);

  // Animate title on scroll
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;

    const fullTitle = "Reminisce";
    const scrollThreshold = 60;

    const handleScroll = () => {
      const scrollTop = main.scrollTop;
      const titleProgress = Math.min(scrollTop / scrollThreshold, 1);
      const lettersToRemove = Math.floor(titleProgress * (fullTitle.length - 1));
      const newTitle = fullTitle.slice(0, fullTitle.length - lettersToRemove);
      setTitleText(newTitle);
    };

    main.addEventListener("scroll", handleScroll);
    return () => main.removeEventListener("scroll", handleScroll);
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
          <div style={styles.pageContainer}>
            <div style={styles.controls}>
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter by name..."
                style={styles.filterInput}
              />
              <label style={styles.checkboxLabel}>
                <input
                  type="checkbox"
                  checked={customOnly}
                  onChange={(e) => setCustomOnly(e.target.checked)}
                  style={styles.checkbox}
                />
                Custom emoji only
              </label>
            </div>

            {loading && <p style={styles.loading}>Loading...</p>}

            {!loading && filteredUsers.length > 0 && (
              <div style={styles.userList}>
                {filteredUsers.map((user) => (
                  <div key={user.id} style={styles.userRow}>
                    <img
                      src={user.image_url || "https://ca.slack-edge.com/T017NA5LEV9-USLACKBOT-sv41d8cd98f0-48"}
                      alt=""
                      style={styles.avatar}
                      onError={(e) => {
                        (e.target as HTMLImageElement).src =
                          "https://ca.slack-edge.com/T017NA5LEV9-USLACKBOT-sv41d8cd98f0-48";
                      }}
                    />
                    <div style={styles.userInfo}>
                      <span style={styles.userName}>{user.name}</span>
                    </div>
                    <div style={styles.emojiList}>
                      {user.top_emoji.map((e, idx) => (
                        <span key={idx} style={styles.emojiItem}>
                          <span style={styles.emojiWrapper}>
                            <EmojiDisplay name={e.emoji} emojiMap={emojiMap} size={28} />
                          </span>
                          <span style={styles.emojiCount}>{e.count}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {!loading && filteredUsers.length === 0 && (
              <p style={styles.noResults}>
                {filter ? `No users matching "${filter}"` : "No emoji usage data found"}
              </p>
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
  pageContainer: {
    maxWidth: "900px",
    margin: "0 auto",
    paddingLeft: "75px",
    paddingTop: "30px",
  },
  controls: {
    display: "flex",
    alignItems: "center",
    gap: "24px",
    marginBottom: "24px",
  },
  filterInput: {
    width: "100%",
    maxWidth: "300px",
    padding: "10px 14px",
    fontSize: "15px",
    border: "1px solid #e0e0e0",
    borderRadius: "6px",
    outline: "none",
    fontFamily: '"Inter", sans-serif',
  },
  checkboxLabel: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    fontSize: "14px",
    fontFamily: '"Inter", sans-serif',
    color: "#555",
    cursor: "pointer",
  },
  checkbox: {
    width: "16px",
    height: "16px",
    cursor: "pointer",
  },
  loading: {
    color: "#888",
    fontStyle: "italic",
  },
  noResults: {
    color: "#888",
    fontStyle: "italic",
  },
  userList: {
    display: "flex",
    flexDirection: "column",
    gap: "16px",
  },
  userRow: {
    display: "flex",
    alignItems: "center",
    gap: "16px",
    padding: "16px",
    background: "#fafafa",
    borderRadius: "8px",
    border: "1px solid #e8e8e8",
  },
  avatar: {
    width: "48px",
    height: "48px",
    borderRadius: "8px",
    flexShrink: 0,
  },
  userInfo: {
    minWidth: "150px",
    flexShrink: 0,
  },
  userName: {
    fontWeight: 600,
    fontSize: "15px",
    color: "#1a1a1a",
    fontFamily: '"Inter", sans-serif',
  },
  emojiList: {
    display: "flex",
    flexWrap: "wrap",
    gap: "8px",
    flex: 1,
  },
  emojiItem: {
    display: "inline-flex",
    flexDirection: "column",
    alignItems: "center",
    minWidth: "40px",
  },
  emojiWrapper: {
    height: "32px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  emojiCount: {
    fontSize: "11px",
    color: "#888",
    fontFamily: '"Inter", sans-serif',
    marginTop: "4px",
  },
};

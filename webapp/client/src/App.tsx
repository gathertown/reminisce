import React, { useState, useEffect, useCallback, useRef } from "react";
import { fetchPeriods, fetchPeriod, getImageProxyUrl } from "./api";
import type { Period, PeriodWithImages } from "./api";
import ImageGalleryModal from "./components/ImageGalleryModal";
import TopMessages from "./components/TopMessages";
import CitedMarkdown from "./components/CitedMarkdown";
import "./markdown.css";

type PeriodType = "week" | "month" | "quarter";
type PeriodCache = Map<number, PeriodWithImages>;

function getUrlParams(): { type: PeriodType; id: number | null } {
  const params = new URLSearchParams(window.location.search);
  const type = (params.get("type") as PeriodType) || "month";
  const id = params.get("id") ? parseInt(params.get("id")!) : null;
  return { type, id };
}

function setUrlParams(type: PeriodType, id: number | null) {
  const params = new URLSearchParams();
  params.set("type", type);
  if (id) params.set("id", id.toString());
  const newUrl = `${window.location.pathname}?${params.toString()}`;
  window.history.pushState({}, "", newUrl);
}

function splitSummary(summary: string): { overview: string; rest: string } {
  // Find where Key Events section starts (or similar next section)
  const keyEventsMatch = summary.match(/\n(#{1,3}\s*(2\.\s*)?Key Events)/i);
  
  if (keyEventsMatch && keyEventsMatch.index !== undefined) {
    return {
      overview: summary.slice(0, keyEventsMatch.index).trim(),
      rest: summary.slice(keyEventsMatch.index).trim(),
    };
  }
  
  // Fallback: return everything as overview if no Key Events section found
  return { overview: summary, rest: "" };
}

function stripOverviewHeading(text: string): string {
  // Remove "## Overview" or "## 1. Overview" heading from the start
  return text.replace(/^#{1,3}\s*(1\.\s*)?(Overview|Executive Summary)\s*\n+/i, "").trim();
}

export default function App() {
  const urlParams = getUrlParams();
  const [periodType, setPeriodType] = useState<PeriodType>(urlParams.type);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [selectedPeriod, setSelectedPeriod] = useState<PeriodWithImages | null>(null);
  const [pendingPeriodId, setPendingPeriodId] = useState<number | null>(urlParams.id);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [titleText, setTitleText] = useState("Reminisce");
  const [scrollProgress, setScrollProgress] = useState(0);
  const [thumbPosition, setThumbPosition] = useState({ top: 100, height: 28 });
  const periodCache = useRef<PeriodCache>(new Map());
  const mainRef = useRef<HTMLElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const periodRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  // Animate title on scroll and track scroll progress
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;

    const fullTitle = "Reminisce";
    const scrollThreshold = 60; // Complete animation within first 60px of scroll

    const handleScroll = () => {
      const scrollTop = main.scrollTop;
      const scrollHeight = main.scrollHeight - main.clientHeight;

      // Title animation
      const titleProgress = Math.min(scrollTop / scrollThreshold, 1);
      const lettersToRemove = Math.floor(titleProgress * (fullTitle.length - 1));
      const newTitle = fullTitle.slice(0, fullTitle.length - lettersToRemove);
      setTitleText(newTitle);

      // Scroll progress for timeline indicator (0 = at bottom, 1 = at top)
      // Based on distance of viewport bottom from content bottom
      const distanceFromBottom = scrollHeight - scrollTop;
      const progress = scrollHeight > 0 ? distanceFromBottom / scrollHeight : 0;
      setScrollProgress(progress);
    };

    main.addEventListener("scroll", handleScroll);
    return () => main.removeEventListener("scroll", handleScroll);
  }, []);

  // Update thumb position based on selected period and scroll progress
  useEffect(() => {
    if (!selectedPeriod || !sidebarRef.current) return;

    const periodButton = periodRefs.current.get(selectedPeriod.id);
    if (!periodButton) return;

    const sidebarRect = sidebarRef.current.getBoundingClientRect();
    const buttonRect = periodButton.getBoundingClientRect();
    const main = mainRef.current;

    const baseTop = buttonRect.top - sidebarRect.top + sidebarRef.current.scrollTop;
    const labelHeight = buttonRect.height;

    // Check if content is fully visible (no scroll needed)
    const noScrollNeeded = main && main.scrollHeight <= main.clientHeight;

    if (noScrollNeeded) {
      // Full height thumb when no scrolling needed
      setThumbPosition({
        top: baseTop,
        height: labelHeight,
      });
    } else {
      // Shrink thumb height based on scroll progress (1 = full, 0 = 3px min)
      // Bottom edge moves down at half the rate, ending at 50% down the label
      const minHeight = 3;
      const newHeight = minHeight + scrollProgress * (labelHeight - minHeight);
      const bottom = baseTop + labelHeight / 2 * (1 + scrollProgress);
      const newTop = bottom - newHeight;

      setThumbPosition({
        top: newTop,
        height: newHeight,
      });
    }
  }, [selectedPeriod, scrollProgress, periods]);

  const loadPeriodById = useCallback(async (id: number) => {
    // Check cache first
    const cached = periodCache.current.get(id);
    if (cached) {
      setSelectedPeriod(cached);
      return;
    }

    setLoading(true);
    try {
      const data = await fetchPeriod(id);
      periodCache.current.set(id, data);
      setSelectedPeriod(data);
    } catch (e) {
      setError("Failed to load period details");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPeriods();
  }, [periodType]);

  useEffect(() => {
    if (periods.length > 0) {
      if (pendingPeriodId) {
        const period = periods.find((p) => p.id === pendingPeriodId);
        if (period?.has_summary) {
          loadPeriodById(pendingPeriodId);
        }
        setPendingPeriodId(null);
      } else if (!selectedPeriod) {
        // Default to July 2020
        const july2020 = periods.find((p) => p.start_date.startsWith("2020-07"));
        if (july2020?.has_summary) {
          selectPeriod(july2020);
        }
      }
    }
  }, [periods, pendingPeriodId, loadPeriodById]);

  useEffect(() => {
    const handlePopState = () => {
      const { type, id } = getUrlParams();
      setPeriodType(type);
      if (id) {
        loadPeriodById(id);
      } else {
        setSelectedPeriod(null);
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [loadPeriodById]);

  // Keyboard navigation for up/down arrows
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't intercept if gallery is open or user is typing
      if (galleryOpen) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      
      const periodsWithSummary = periods.filter((p) => p.has_summary);
      if (periodsWithSummary.length === 0) return;
      
      const currentIndex = selectedPeriod 
        ? periodsWithSummary.findIndex((p) => p.id === selectedPeriod.id)
        : -1;
      
      let newIndex: number;
      if (e.key === "ArrowUp") {
        // Up = go to newer (earlier in list)
        newIndex = currentIndex <= 0 ? 0 : currentIndex - 1;
      } else {
        // Down = go to older (later in list)
        newIndex = currentIndex < 0 ? 0 : Math.min(currentIndex + 1, periodsWithSummary.length - 1);
      }
      
      const newPeriod = periodsWithSummary[newIndex];
      if (newPeriod && newPeriod.id !== selectedPeriod?.id) {
        e.preventDefault();
        selectPeriod(newPeriod);
      }
    };
    
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [periods, selectedPeriod, galleryOpen]);

  async function loadPeriods() {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchPeriods(periodType);
      setPeriods(data);
      setSelectedPeriod(null);
      // Preload all periods with summaries in background
      preloadAllPeriods(data);
    } catch (e) {
      setError("Failed to load periods");
    } finally {
      setLoading(false);
    }
  }

  function preloadAllPeriods(periodList: Period[]) {
    const toPreload = periodList.filter((p) => p.has_summary && !periodCache.current.has(p.id));
    // Fetch in batches to avoid overwhelming the server
    const batchSize = 5;
    let index = 0;
    
    function loadNextBatch() {
      const batch = toPreload.slice(index, index + batchSize);
      if (batch.length === 0) return;
      
      Promise.all(
        batch.map((p) =>
          fetchPeriod(p.id)
            .then((data) => periodCache.current.set(p.id, data))
            .catch(() => {})
        )
      ).then(() => {
        index += batchSize;
        // Small delay between batches
        setTimeout(loadNextBatch, 100);
      });
    }
    
    loadNextBatch();
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  function handlePeriodTypeChange(type: PeriodType) {
    setPeriodType(type);
    setSelectedPeriod(null);
    setUrlParams(type, null);
  }

  function goToJuly2020() {
    const july2020 = periods.find((p) => p.start_date.startsWith("2020-07"));
    if (july2020?.has_summary) {
      selectPeriod(july2020);
    }
  }

  async function selectPeriod(period: Period) {
    setUrlParams(periodType, period.id);
    
    // Scroll main pane to top
    mainRef.current?.scrollTo({ top: 0 });
    
    // Check cache first
    const cached = periodCache.current.get(period.id);
    if (cached) {
      setSelectedPeriod(cached);
      return;
    }

    setLoading(true);
    try {
      const data = await fetchPeriod(period.id);
      periodCache.current.set(period.id, data);
      setSelectedPeriod(data);
    } catch (e) {
      setError("Failed to load period details");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={styles.container}>
      <div style={styles.content}>
        <aside ref={sidebarRef} style={styles.sidebar} className="sidebar-no-scrollbar">
          {/* Timeline indicator track */}
          <div style={styles.timelineTrack}>
            <div
              style={{
                ...styles.timelineThumb,
                top: thumbPosition.top,
                height: thumbPosition.height,
              }}
            />
          </div>
          <div style={styles.periodListContainer}>
            <a href="/search" style={styles.searchLink}>
              <svg style={styles.searchIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.35-4.35" />
              </svg>
              Search
            </a>
            {loading && !selectedPeriod && <p style={styles.loading}>Loading...</p>}
            {error && <p style={styles.error}>{error}</p>}

            <div style={styles.periodList}>
            {periodType === "month" ? (
              // Group months by year
              (() => {
                const byYear: Record<string, Period[]> = {};
                for (const period of periods) {
                  const year = period.start_date.slice(0, 4);
                  if (!byYear[year]) byYear[year] = [];
                  byYear[year].push(period);
                }
                return Object.entries(byYear).map(([year, yearPeriods]) => (
                  <div key={year}>
                    <h3 style={styles.yearHeading}>{year}</h3>
                    {yearPeriods.map((period) => (
                      <button
                        key={period.id}
                        ref={(el) => {
                          if (el) periodRefs.current.set(period.id, el);
                        }}
                        onClick={() => selectPeriod(period)}
                        style={styles.periodItem}
                      >
                        <span style={styles.periodLabel}>
                          {period.label.replace(` ${year}`, "")}
                        </span>
                        {!period.has_summary && (
                          <span style={styles.noSummary}>No summary</span>
                        )}
                      </button>
                    ))}
                  </div>
                ));
              })()
            ) : (
              periods.map((period) => (
                <button
                  key={period.id}
                  ref={(el) => {
                    if (el) periodRefs.current.set(period.id, el);
                  }}
                  onClick={() => selectPeriod(period)}
                  style={styles.periodItem}
                >
                  <span style={styles.periodLabel}>{period.label}</span>
                  {!period.has_summary && (
                    <span style={styles.noSummary}>No summary</span>
                  )}
                </button>
              ))
            )}
            </div>
          </div>
        </aside>

        <main ref={mainRef} style={styles.main} className="main-scrollbar">
          <header style={styles.header}>
            <h1 style={styles.title} onClick={goToJuly2020}>{titleText}</h1>
          </header>
          {selectedPeriod ? (
            <article style={styles.article}>
              <h2 style={selectedPeriod.title ? styles.articleTitleSerif : styles.articleTitle}>
                {selectedPeriod.title || selectedPeriod.label}
              </h2>

              {selectedPeriod.summary && (() => {
                const { overview } = splitSummary(selectedPeriod.summary);
                return overview ? (
                  <div className="markdown-content" style={styles.overview}>
                    <CitedMarkdown content={stripOverviewHeading(overview)} referencesFrom={selectedPeriod.summary} />
                  </div>
                ) : null;
              })()}

              {selectedPeriod.images.length > 0 && (
                <div
                  style={styles.imageGallery}
                  onClick={() => setGalleryOpen(true)}
                >
                  <h3 style={styles.galleryTitle}>
                    Images ({selectedPeriod.images.length}) — click to view all
                  </h3>
                  <div style={styles.imageGrid}>
                    {selectedPeriod.images.slice(0, 12).map((img) => (
                      <div key={img.id} style={styles.imageWrapper}>
                        <img
                          src={getImageProxyUrl(img.slack_url)}
                          alt={img.filename || "Image"}
                          style={styles.image}
                          loading="lazy"
                          onError={(e) => {
                            (e.target as HTMLImageElement).style.display = "none";
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <ImageGalleryModal
                images={selectedPeriod.images}
                isOpen={galleryOpen}
                onClose={() => setGalleryOpen(false)}
              />

              <TopMessages periodId={selectedPeriod.id} />

              {selectedPeriod.summary && (() => {
                const { rest } = splitSummary(selectedPeriod.summary);
                return rest ? (
                  <div className="markdown-content">
                    <CitedMarkdown content={rest} referencesFrom={selectedPeriod.summary} />
                  </div>
                ) : null;
              })()}
            </article>
          ) : (
            <div style={styles.placeholder}>
              <p>Select a period from the timeline to view its summary</p>
            </div>
          )}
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
  header: {
    padding: "15px 20px 12px 15px",
    background: "transparent",
    position: "sticky",
    top: 0,
    zIndex: 1,
  },
  title: {
    fontSize: "42px",
    fontWeight: 400,
    fontFamily: '"Sacramento", cursive',
    color: "#272DCE",
    margin: 0,
    lineHeight: 1,
    cursor: "pointer",
  },
  subtitle: {
    fontSize: "14px",
    color: "#666",
    margin: "0 0 0 4px",
  },
  tabs: {
    display: "flex",
    gap: "8px",
  },
  tab: {
    padding: "8px 16px",
    border: "1px solid #ccc",
    borderRadius: "4px",
    background: "transparent",
    color: "#666",
    cursor: "pointer",
    fontSize: "14px",
    fontFamily: '"Inter", sans-serif',
    transition: "all 0.2s",
  },
  tabActive: {
    background: "#1a1a1a",
    color: "#fff",
    borderColor: "#1a1a1a",
  },
  content: {
    display: "flex",
    flex: 1,
    overflow: "hidden",
    minHeight: 0,
  },
  sidebar: {
    position: "relative",
    width: "185px",
    background: "#fff",
    overflowY: "auto",
    overflowX: "hidden",
    flexShrink: 0,
    scrollbarWidth: "none",
    msOverflowStyle: "none",
    order: 1,
  },
  periodListContainer: {
    paddingTop: "100px",
    paddingBottom: "16px",
  },
  searchLink: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    padding: "15px 16px 0 16px",
    fontSize: "14px",
    fontFamily: '"Inter", sans-serif',
    color: "#666",
    textDecoration: "none",
  },
  searchIcon: {
    width: "16px",
    height: "16px",
  },
  yearHeading: {
    fontSize: "13px",
    fontWeight: 600,
    fontFamily: '"Inter", sans-serif',
    color: "#333",
    padding: "16px 16px 8px",
    margin: 0,
  },
  periodList: {
    display: "flex",
    flexDirection: "column",
  },
  periodItem: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    width: "100%",
    padding: "6px 16px",
    border: "none",
    background: "transparent",
    color: "#303030",
    cursor: "pointer",
    textAlign: "left",
    outline: "none",
  },
  timelineTrack: {
    position: "absolute",
    left: 0,
    top: 0,
    width: "3px",
    height: "100%",
    background: "#fff",
  },
  timelineThumb: {
    position: "absolute",
    left: 0,
    width: "3px",
    background: "#272DCE",
    transition: "top 0.15s ease-out, height 0.15s ease-out",
  },
  periodItemDisabled: {
    color: "#bbb",
    cursor: "not-allowed",
  },
  periodLabel: {
    fontSize: "14px",
  },
  noSummary: {
    fontSize: "11px",
    color: "#aaa",
    marginTop: "2px",
    fontStyle: "italic",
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
  article: {
    maxWidth: "720px",
    margin: "0 auto",
    paddingLeft: "75px",
    paddingTop: "30px",
  },
  articleTitle: {
    fontSize: "38px",
    fontWeight: 600,
    fontFamily: '"Inter", sans-serif',
    color: "#1a1a1a",
    marginBottom: "24px",
    letterSpacing: "-0.5px",
    lineHeight: "50px",
  },
  articleTitleSerif: {
    fontSize: "38px",
    fontWeight: 400,
    fontFamily: '"Georgia", "Times New Roman", serif',
    fontStyle: "italic",
    color: "#1a1a1a",
    marginBottom: "24px",
    lineHeight: "50px",
  },
  periodSubtitle: {
    fontSize: "14px",
    color: "#666",
    marginTop: 0,
    marginBottom: "24px",
  },
  dateRange: {
    fontSize: "14px",
    color: "#888",
    marginBottom: "24px",
    fontStyle: "italic",
  },
  overview: {
    marginBottom: "32px",
  },
  imageGallery: {
    marginBottom: "32px",
    padding: "24px",
    background: "#fafafa",
    borderRadius: "8px",
    border: "1px solid #e0e0e0",
    cursor: "pointer",
    transition: "background 0.15s",
  },
  galleryTitle: {
    fontSize: "12px",
    fontWeight: 600,
    fontFamily: '"Inter", sans-serif',
    color: "#666",
    marginBottom: "16px",
    textTransform: "uppercase",
    letterSpacing: "0.5px",
  },
  imageGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(100px, 1fr))",
    gap: "8px",
  },
  imageWrapper: {
    aspectRatio: "1",
    overflow: "hidden",
    borderRadius: "2px",
    background: "#eee",
  },
  image: {
    width: "100%",
    height: "100%",
    objectFit: "cover",
  },
  placeholder: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: "100%",
    color: "#999",
    fontSize: "16px",
    fontStyle: "italic",
  },
  loading: {
    padding: "16px",
    color: "#888",
    textAlign: "center",
  },
  error: {
    padding: "16px",
    color: "#c00",
    textAlign: "center",
  },
};

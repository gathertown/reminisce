import React, { useState, useEffect, useCallback, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { fetchPeriods, fetchPeriod, getImageProxyUrl } from "./api";
import type { Period, PeriodWithImages } from "./api";
import ImageGalleryModal from "./components/ImageGalleryModal";
import TopMessages from "./components/TopMessages";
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

export default function App() {
  const urlParams = getUrlParams();
  const [periodType, setPeriodType] = useState<PeriodType>(urlParams.type);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [selectedPeriod, setSelectedPeriod] = useState<PeriodWithImages | null>(null);
  const [pendingPeriodId, setPendingPeriodId] = useState<number | null>(urlParams.id);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const periodCache = useRef<PeriodCache>(new Map());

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
    if (pendingPeriodId && periods.length > 0) {
      const period = periods.find((p) => p.id === pendingPeriodId);
      if (period?.has_summary) {
        loadPeriodById(pendingPeriodId);
      }
      setPendingPeriodId(null);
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

  async function selectPeriod(period: Period) {
    setUrlParams(periodType, period.id);
    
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
      <header style={styles.header}>
        <h1 style={styles.title}>Reminisce</h1>
        <p style={styles.subtitle}>Gather Slack Archive</p>

        {/* Period type selector hidden for now
        <div style={styles.tabs}>
          {(["week", "month", "quarter"] as PeriodType[]).map((type) => (
            <button
              key={type}
              onClick={() => handlePeriodTypeChange(type)}
              style={{
                ...styles.tab,
                ...(periodType === type ? styles.tabActive : {}),
              }}
            >
              {type.charAt(0).toUpperCase() + type.slice(1)}s
            </button>
          ))}
        </div>
        */}
      </header>

      <div style={styles.content}>
        <aside style={styles.sidebar}>
          <h2 style={styles.sidebarTitle}>Timeline</h2>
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
                        onMouseEnter={() => selectPeriod(period)}
                        style={{
                          ...styles.periodItem,
                          ...(selectedPeriod?.id === period.id ? styles.periodItemActive : {}),
                        }}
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
                  onMouseEnter={() => selectPeriod(period)}
                  style={{
                    ...styles.periodItem,
                    ...(selectedPeriod?.id === period.id ? styles.periodItemActive : {}),
                  }}
                >
                  <span style={styles.periodLabel}>{period.label}</span>
                  {!period.has_summary && (
                    <span style={styles.noSummary}>No summary</span>
                  )}
                </button>
              ))
            )}
          </div>
        </aside>

        <main style={styles.main}>
          {selectedPeriod ? (
            <article style={styles.article}>
              <h2 style={styles.articleTitle}>{selectedPeriod.label}</h2>
              <p style={styles.dateRange}>
                {selectedPeriod.start_date} to {selectedPeriod.end_date}
              </p>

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

              <div className="markdown-content">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    img: ({ src, alt }) => {
                      const imgStyle: React.CSSProperties = {
                        maxWidth: "400px",
                        maxHeight: "300px",
                        width: "auto",
                        height: "auto",
                        borderRadius: "4px",
                        border: "1px solid #e0e0e0",
                        padding: "8px",
                        background: "#fafafa",
                        margin: "24px 0",
                        display: "block",
                        boxShadow: "0 1px 3px rgba(0,0,0,0.08)",
                      };
                      // Handle /slack-image/FILE_ID format - proxy through backend
                      if (src?.startsWith("/slack-image/")) {
                        return (
                          <img
                            src={`/api${src}`}
                            alt={alt || "Image"}
                            style={imgStyle}
                            loading="lazy"
                          />
                        );
                      }
                      // Handle old slack:// format for backwards compatibility
                      if (src?.startsWith("slack://")) {
                        const fileId = src.replace("slack://", "");
                        return (
                          <img
                            src={`/api/slack-image/${fileId}`}
                            alt={alt || "Image"}
                            style={imgStyle}
                            loading="lazy"
                          />
                        );
                      }
                      return <img src={src} alt={alt} style={imgStyle} />;
                    },
                  }}
                >
                  {selectedPeriod.summary || ""}
                </ReactMarkdown>
              </div>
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
    minHeight: "100vh",
    display: "flex",
    flexDirection: "column",
  },
  header: {
    padding: "24px 32px",
    borderBottom: "1px solid #e0e0e0",
    background: "#fafafa",
  },
  title: {
    fontSize: "28px",
    fontWeight: 700,
    fontFamily: '"Inter", sans-serif',
    color: "#1a1a1a",
    marginBottom: "4px",
    letterSpacing: "-0.5px",
  },
  subtitle: {
    fontSize: "14px",
    color: "#666",
    marginBottom: "20px",
    fontStyle: "italic",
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
  },
  sidebar: {
    width: "280px",
    borderRight: "1px solid #e0e0e0",
    background: "#fafafa",
    overflow: "auto",
    padding: "16px 0",
  },
  sidebarTitle: {
    fontSize: "11px",
    fontWeight: 600,
    fontFamily: '"Inter", sans-serif',
    color: "#888",
    textTransform: "uppercase",
    letterSpacing: "1px",
    padding: "0 16px 12px",
  },
  yearHeading: {
    fontSize: "13px",
    fontWeight: 600,
    fontFamily: '"Inter", sans-serif',
    color: "#333",
    padding: "16px 16px 8px",
    margin: 0,
    borderTop: "1px solid #e0e0e0",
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
    color: "#333",
    cursor: "pointer",
    textAlign: "left",
    transition: "background 0.2s",
    outline: "none",
    borderLeft: "3px solid transparent",
  },
  periodItemActive: {
    background: "#fff",
    borderLeft: "3px solid #1a1a1a",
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
    overflow: "auto",
    padding: "48px 32px",
    background: "#fff",
  },
  article: {
    maxWidth: "720px",
    margin: "0 auto",
  },
  articleTitle: {
    fontSize: "32px",
    fontWeight: 600,
    fontFamily: '"Inter", sans-serif',
    color: "#1a1a1a",
    marginBottom: "8px",
    letterSpacing: "-0.5px",
  },
  dateRange: {
    fontSize: "14px",
    color: "#888",
    marginBottom: "32px",
    fontStyle: "italic",
    borderBottom: "1px solid #e0e0e0",
    paddingBottom: "24px",
  },
  imageGallery: {
    marginBottom: "32px",
    padding: "16px",
    background: "#fafafa",
    borderRadius: "4px",
    border: "1px solid #e0e0e0",
    cursor: "pointer",
    transition: "background 0.15s",
  },
  galleryTitle: {
    fontSize: "12px",
    fontWeight: 600,
    fontFamily: '"Inter", sans-serif',
    color: "#666",
    marginBottom: "12px",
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

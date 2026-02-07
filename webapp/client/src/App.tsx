import React, { useState, useEffect, useCallback, useRef } from "react";
import { fetchPeriods, fetchPeriod, getImageProxyUrl, fetchTopMessages } from "./api";
import type { Period, PeriodWithImages, ImageRecord, TopMessagesResponse } from "./api";
import ImageGalleryModal from "./components/ImageGalleryModal";
import TopMessages from "./components/TopMessages";
import CitedMarkdown from "./components/CitedMarkdown";
import { useAuth } from "./auth";
import "./markdown.css";

type PeriodType = "week" | "month" | "quarter";
type PeriodCache = Map<number, PeriodWithImages>;

function getUrlParams(): { type: PeriodType; id: number | null; imageId: number | null } {
  const params = new URLSearchParams(window.location.search);
  const type = (params.get("type") as PeriodType) || "month";
  const id = params.get("id") ? parseInt(params.get("id")!) : null;
  const imageId = params.get("image") ? parseInt(params.get("image")!) : null;
  return { type, id, imageId };
}

function setUrlParams(type: PeriodType, id: number | null, imageId?: number | null) {
  const params = new URLSearchParams();
  params.set("type", type);
  if (id) params.set("id", id.toString());
  if (imageId) params.set("image", imageId.toString());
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

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash);
}

function selectLayout(title: string): 2 | 3 {
  // Layout1 (two-pane left image) is commented out for now
  return ((hashString(title) % 2) + 2) as 2 | 3;
}

function getPrioritizedImages(images: ImageRecord[]): ImageRecord[] {
  const captioned = images.filter(img => img.caption);
  const uncaptioned = images
    .filter(img => !img.caption)
    .sort((a, b) => (b.reaction_count || 0) - (a.reaction_count || 0));
  return [...captioned, ...uncaptioned];
}

function preloadImages(images: ImageRecord[], count = 5): Promise<void[]> {
  const prioritized = getPrioritizedImages(images).slice(0, count);
  return Promise.all(
    prioritized.map(
      (img) =>
        new Promise<void>((resolve) => {
          const image = new Image();
          image.onload = () => resolve();
          image.onerror = () => resolve(); // Don't fail if image fails to load
          image.src = getImageProxyUrl(img.slack_url);
        })
    )
  );
}

interface LayoutProps {
  period: PeriodWithImages;
  overview: string;
  images: ImageRecord[];
  onImageClick: (imageId: number) => void;
  periodId: number;
  prefetchedTopMessages?: TopMessagesResponse;
}

function FeaturedImage({ img, style, containerStyle, onClick }: { img: ImageRecord; style?: React.CSSProperties; containerStyle?: React.CSSProperties; onClick?: () => void }) {
  return (
    <div onClick={onClick} style={{ cursor: onClick ? "pointer" : undefined, ...containerStyle }}>
      <img
        src={getImageProxyUrl(img.slack_url)}
        alt={img.caption || img.filename || "Image"}
        style={{ ...styles.featuredImage, ...style }}
        loading="lazy"
        onError={(e) => {
          (e.target as HTMLImageElement).style.display = "none";
        }}
      />
      {img.caption && <p style={styles.imageCaption}>{img.caption}</p>}
    </div>
  );
}

function ImageStrip({ images, onImageClick }: { images: ImageRecord[]; onImageClick: (imageId: number) => void }) {
  if (images.length === 0) return null;
  return (
    <div style={styles.imageStrip}>
      {images.slice(0, 4).map((img) => (
        <div key={img.id} onClick={() => onImageClick(img.id)} style={{ cursor: "pointer" }}>
          <img
            src={getImageProxyUrl(img.slack_url)}
            alt={img.caption || img.filename || "Image"}
            style={styles.stripImage}
            loading="lazy"
            onError={(e) => {
              (e.target as HTMLImageElement).style.display = "none";
            }}
          />
          {img.caption && <p style={styles.stripCaption}>{img.caption}</p>}
        </div>
      ))}
    </div>
  );
}

function Layout1({ period, overview, images, onImageClick, periodId, prefetchedTopMessages }: LayoutProps) {
  const featuredImage = images[0];
  const stripImages = images.slice(1, 5);

  return (
    <>
      <div style={styles.twoColumnHeader}>
        <div style={styles.fillPane}>
          <h2 style={period.title ? styles.articleTitleSerif : styles.articleTitle}>
            {period.title || period.label}
          </h2>
          {featuredImage && (
            <FeaturedImage
              img={featuredImage}
              onClick={() => onImageClick(featuredImage.id)}
              containerStyle={{ flex: 1 }}
              style={{ height: "90%", width: "100%", aspectRatio: "unset", maxHeight: "70vh" }}
            />
          )}
        </div>
        <div style={styles.centeredPane}>
          {overview && (
            <div className="markdown-content">
              <CitedMarkdown content={stripOverviewHeading(overview)} referencesFrom={period.summary || ""} />
            </div>
          )}
        </div>
      </div>
      <TopMessages periodId={periodId} fullWidth prefetchedData={prefetchedTopMessages} />
      <ImageStrip images={stripImages} onImageClick={onImageClick} />
    </>
  );
}

function formatPeriodDate(label: string): string {
  // label is like "2021-03" or "March 2021"
  const match = label.match(/^(\d{4})-(\d{2})$/);
  if (match) {
    const date = new Date(parseInt(match[1]), parseInt(match[2]) - 1);
    return date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  }
  return label;
}

function Layout2({ period, overview, images, onImageClick, periodId, prefetchedTopMessages }: LayoutProps) {
  const featuredImage = images[0];
  const stripImages = images.slice(1, 5);

  const featuredUsers = React.useMemo(() => {
    if (!prefetchedTopMessages) return [];
    return [...new Set(
      prefetchedTopMessages.messages
        .map((msg) => msg.display_name || msg.real_name)
        .filter((name): name is string => !!name)
    )].slice(0, 3);
  }, [prefetchedTopMessages]);

  return (
    <>
      <div style={styles.twoColumnHeader}>
        <div style={styles.centeredPane}>
          <div>
            <h2 style={{ ...(period.title ? styles.articleTitleSerif : styles.articleTitle), fontSize: "48px", lineHeight: "56px" }}>
              {period.title || period.label}
            </h2>
            <p style={styles.periodDate}>{formatPeriodDate(period.label)}</p>
            <p style={styles.featuredUsers}>
              {featuredUsers.length > 0 ? `Featuring ${featuredUsers.join(", ")} and more` : "Featuring..."}
            </p>
          </div>
        </div>
        <div style={styles.fillPane}>
          {featuredImage && (
            <FeaturedImage
              img={featuredImage}
              onClick={() => onImageClick(featuredImage.id)}
              containerStyle={{ height: "100%" }}
              style={{ height: "90%", width: "100%", aspectRatio: "unset", maxHeight: "70vh" }}
            />
          )}
        </div>
      </div>
      {overview && (
        <div style={styles.singleColumn}>
          <div className="markdown-content" style={styles.overview}>
            <CitedMarkdown content={stripOverviewHeading(overview)} referencesFrom={period.summary || ""} />
          </div>
        </div>
      )}
      <TopMessages periodId={periodId} fullWidth prefetchedData={prefetchedTopMessages} />
      <ImageStrip images={stripImages} onImageClick={onImageClick} />
    </>
  );
}

function Layout3({ period, overview, images, onImageClick, periodId, prefetchedTopMessages }: LayoutProps) {
  const heroImage = images[0];
  const stripImages = images.slice(1, 5);

  const featuredUsers = React.useMemo(() => {
    if (!prefetchedTopMessages) return [];
    return [...new Set(
      prefetchedTopMessages.messages
        .map((msg) => msg.display_name || msg.real_name)
        .filter((name): name is string => !!name)
    )].slice(0, 3);
  }, [prefetchedTopMessages]);

  return (
    <>
      <div style={{ ...styles.singleColumn, textAlign: "center" as const, marginBottom: "32px" }}>
        <h2 style={{ ...(period.title ? styles.articleTitleSerif : styles.articleTitle), fontSize: "48px", lineHeight: "56px", textAlign: "center" as const }}>
          {period.title || period.label}
        </h2>
        <p style={{ ...styles.periodDate, marginTop: "16px" }}>{formatPeriodDate(period.label)}</p>
        <p style={styles.featuredUsers}>
          {featuredUsers.length > 0 ? `Featuring ${featuredUsers.join(", ")} and more` : "Featuring..."}
        </p>
      </div>
      {heroImage && (
        <div onClick={() => onImageClick(heroImage.id)} style={{ cursor: "pointer", paddingLeft: "75px" }}>
          <img
            src={getImageProxyUrl(heroImage.slack_url)}
            alt={heroImage.caption || heroImage.filename || "Image"}
            style={styles.heroImage}
            loading="lazy"
            onError={(e) => {
              (e.target as HTMLImageElement).style.display = "none";
            }}
          />
          {heroImage.caption && <p style={{ ...styles.imageCaption, textAlign: "center" as const, marginBottom: "32px" }}>{heroImage.caption}</p>}
        </div>
      )}
      <div style={styles.singleColumn}>
        {overview && (
          <div className="markdown-content" style={styles.overview}>
            <CitedMarkdown content={stripOverviewHeading(overview)} referencesFrom={period.summary || ""} />
          </div>
        )}
      </div>
      <TopMessages periodId={periodId} fullWidth prefetchedData={prefetchedTopMessages} />
      <ImageStrip images={stripImages} onImageClick={onImageClick} />
    </>
  );
}

export default function App() {
  const { user, logout } = useAuth();
  const urlParams = getUrlParams();
  const [periodType, setPeriodType] = useState<PeriodType>(urlParams.type);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [selectedPeriod, setSelectedPeriod] = useState<PeriodWithImages | null>(null);
  const [pendingPeriodId, setPendingPeriodId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [galleryImageId, setGalleryImageId] = useState<number | null>(urlParams.imageId);
  const [titleText, setTitleText] = useState("Reminisce");
  const [scrollProgress, setScrollProgress] = useState(0);
  const [thumbPosition, setThumbPosition] = useState({ top: 100, height: 28 });
  const periodCache = useRef<PeriodCache>(new Map());
  const mainRef = useRef<HTMLElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const periodRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const loadIdRef = useRef(0); // Used to cancel stale loads
  const [isNarrowScreen, setIsNarrowScreen] = useState(window.innerWidth < 900);

  // Track window width for responsive layout
  useEffect(() => {
    const handleResize = () => setIsNarrowScreen(window.innerWidth < 900);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // Update document title when period changes
  useEffect(() => {
    if (selectedPeriod) {
      const title = selectedPeriod.title || selectedPeriod.label;
      const date = formatPeriodDate(selectedPeriod.label);
      document.title = `${title} | ${date}`;
    } else {
      document.title = "Reminisce";
    }
  }, [selectedPeriod]);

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

  // Update thumb position based on selected/pending period and scroll progress
  const activePeriodId = pendingPeriodId ?? selectedPeriod?.id;
  useEffect(() => {
    if (!activePeriodId || !sidebarRef.current) return;

    const periodButton = periodRefs.current.get(activePeriodId);
    if (!periodButton) return;

    const sidebarRect = sidebarRef.current.getBoundingClientRect();
    const buttonRect = periodButton.getBoundingClientRect();
    const main = mainRef.current;

    const baseTop = buttonRect.top - sidebarRect.top + sidebarRef.current.scrollTop;
    const labelHeight = buttonRect.height;

    // Check if content is fully visible (no scroll needed)
    const noScrollNeeded = main && main.scrollHeight <= main.clientHeight;

    // When transitioning to new period, show full height thumb at new position
    if (isTransitioning || noScrollNeeded) {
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
  }, [activePeriodId, scrollProgress, periods, isTransitioning]);

  const loadPeriodById = useCallback(async (id: number) => {
    // Increment load ID to cancel any in-progress loads
    const thisLoadId = ++loadIdRef.current;
    
    // Update thumb position immediately
    setPendingPeriodId(id);
    setScrollProgress(1); // Reset to full height thumb
    
    // Check cache first - if we have prefetched data, use it immediately
    const cached = periodCache.current.get(id);
    if (cached?.prefetchedTopMessages) {
      // Preload images before showing cached content
      setIsTransitioning(true);
      await preloadImages(cached.images);
      if (loadIdRef.current !== thisLoadId) return; // Cancelled
      setSelectedPeriod(cached);
      setPendingPeriodId(null);
      setIsTransitioning(false);
      return;
    }

    setIsTransitioning(true);
    try {
      // Fetch period and top messages in parallel
      const [periodData, topMessagesData] = await Promise.all([
        cached || fetchPeriod(id),
        fetchTopMessages(id, 5),
      ]);
      
      if (loadIdRef.current !== thisLoadId) return; // Cancelled
      
      const fullData: PeriodWithImages = {
        ...periodData,
        prefetchedTopMessages: topMessagesData,
      };
      
      // Preload images before displaying
      await preloadImages(fullData.images);
      
      if (loadIdRef.current !== thisLoadId) return; // Cancelled
      
      periodCache.current.set(id, fullData);
      setSelectedPeriod(fullData);
    } catch (e) {
      if (loadIdRef.current !== thisLoadId) return; // Cancelled
      console.error("Failed to load period details", e);
    } finally {
      if (loadIdRef.current === thisLoadId) {
        setPendingPeriodId(null);
        setIsTransitioning(false);
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    loadPeriods();
  }, [periodType]);

  useEffect(() => {
    if (periods.length > 0) {
      // Always check URL for the period to load
      const urlParams = getUrlParams();
      const urlPeriodId = urlParams.id;

      if (urlPeriodId) {
        const period = periods.find((p) => p.id === urlPeriodId);
        if (period?.has_summary && selectedPeriod?.id !== urlPeriodId) {
          loadPeriodById(urlPeriodId);
        }
      } else if (!selectedPeriod) {
        // Default to July 2020 only if no period in URL
        const july2020 = periods.find((p) => p.start_date.startsWith("2020-07"));
        if (july2020?.has_summary) {
          selectPeriod(july2020);
        }
      }
    }
  }, [periods, selectedPeriod, loadPeriodById]);

  // Scroll the active period label into view (centered) on initial page load only
  const initialScrollDone = useRef(false);
  useEffect(() => {
    if (!selectedPeriod || !sidebarRef.current || initialScrollDone.current) return;
    
    const periodButton = periodRefs.current.get(selectedPeriod.id);
    if (!periodButton) return;
    
    // Use a small delay to ensure the DOM is ready
    requestAnimationFrame(() => {
      periodButton.scrollIntoView({
        behavior: "instant",
        block: "center",
      });
      initialScrollDone.current = true;
    });
  }, [selectedPeriod?.id]);

  useEffect(() => {
    const handlePopState = () => {
      const { type, id, imageId } = getUrlParams();
      setPeriodType(type);
      setGalleryImageId(imageId);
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
      if (galleryImageId !== null) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      
      const periodsWithSummary = periods.filter((p) => p.has_summary);
      if (periodsWithSummary.length === 0) return;
      
      // Use pending period if transitioning, otherwise use selected period
      const currentId = pendingPeriodId ?? selectedPeriod?.id;
      const currentIndex = currentId
        ? periodsWithSummary.findIndex((p) => p.id === currentId)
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
      if (newPeriod && newPeriod.id !== currentId) {
        e.preventDefault();
        selectPeriod(newPeriod);
      }
    };
    
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [periods, selectedPeriod, pendingPeriodId, galleryImageId]);

  async function loadPeriods() {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchPeriods(periodType);
      setPeriods(data);
      setSelectedPeriod(null);
      // Preload all periods with summaries in background (toggle on/off here)
      // preloadAllPeriods(data);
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
          Promise.all([
            fetchPeriod(p.id),
            fetchTopMessages(p.id, 5),
          ])
            .then(([periodData, topMessagesData]) => {
              const fullData: PeriodWithImages = {
                ...periodData,
                prefetchedTopMessages: topMessagesData,
              };
              periodCache.current.set(p.id, fullData);
            })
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
    // Increment load ID to cancel any in-progress loads
    const thisLoadId = ++loadIdRef.current;
    
    setUrlParams(periodType, period.id);
    
    // Update thumb position immediately
    setPendingPeriodId(period.id);
    setScrollProgress(1); // Reset to full height thumb
    
    // Scroll main pane to top
    mainRef.current?.scrollTo({ top: 0 });
    
    // Check cache first - if we have prefetched data, use it immediately
    const cached = periodCache.current.get(period.id);
    if (cached?.prefetchedTopMessages) {
      // Preload images before showing cached content
      setIsTransitioning(true);
      await preloadImages(cached.images);
      if (loadIdRef.current !== thisLoadId) return; // Cancelled
      setSelectedPeriod(cached);
      setPendingPeriodId(null);
      setIsTransitioning(false);
      return;
    }

    setIsTransitioning(true);
    try {
      // Fetch period and top messages in parallel
      const [periodData, topMessagesData] = await Promise.all([
        cached || fetchPeriod(period.id),
        fetchTopMessages(period.id, 5),
      ]);
      
      if (loadIdRef.current !== thisLoadId) return; // Cancelled
      
      const fullData: PeriodWithImages = {
        ...periodData,
        prefetchedTopMessages: topMessagesData,
      };
      
      // Preload images before displaying
      await preloadImages(fullData.images);
      
      if (loadIdRef.current !== thisLoadId) return; // Cancelled
      
      periodCache.current.set(period.id, fullData);
      setSelectedPeriod(fullData);
    } catch (e) {
      if (loadIdRef.current !== thisLoadId) return; // Cancelled
      console.error("Failed to load period details", e);
    } finally {
      if (loadIdRef.current === thisLoadId) {
        setPendingPeriodId(null);
        setIsTransitioning(false);
        setLoading(false);
      }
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
            {user?.role === "admin" && (
              <a href="/admin" style={styles.searchLink}>
                <svg style={styles.searchIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
                Users
              </a>
            )}
            <button onClick={logout} style={styles.signOutButton}>
              <svg style={styles.searchIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" y1="12" x2="9" y2="12" />
              </svg>
              Sign out
            </button>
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
            (() => {
              const layout = isNarrowScreen ? 3 : selectLayout(selectedPeriod.title || selectedPeriod.label);
              const images = getPrioritizedImages(selectedPeriod.images);
              const { overview, rest } = splitSummary(selectedPeriod.summary || "");

              return (
                <article style={{ ...styles.article, opacity: isTransitioning ? 0.4 : 1, transition: "opacity 0.2s ease-out" }}>
                  {layout === 1 && (
                    <Layout1
                      key={selectedPeriod.id}
                      period={selectedPeriod}
                      overview={overview}
                      images={images}
                      onImageClick={(imageId) => {
                        setGalleryImageId(imageId);
                        setUrlParams(periodType, selectedPeriod.id, imageId);
                      }}
                      periodId={selectedPeriod.id}
                      prefetchedTopMessages={selectedPeriod.prefetchedTopMessages}
                    />
                  )}
                  {layout === 2 && (
                    <Layout2
                      key={selectedPeriod.id}
                      period={selectedPeriod}
                      overview={overview}
                      images={images}
                      onImageClick={(imageId) => {
                        setGalleryImageId(imageId);
                        setUrlParams(periodType, selectedPeriod.id, imageId);
                      }}
                      periodId={selectedPeriod.id}
                      prefetchedTopMessages={selectedPeriod.prefetchedTopMessages}
                    />
                  )}
                  {layout === 3 && (
                    <Layout3
                      key={selectedPeriod.id}
                      period={selectedPeriod}
                      overview={overview}
                      images={images}
                      onImageClick={(imageId) => {
                        setGalleryImageId(imageId);
                        setUrlParams(periodType, selectedPeriod.id, imageId);
                      }}
                      periodId={selectedPeriod.id}
                      prefetchedTopMessages={selectedPeriod.prefetchedTopMessages}
                    />
                  )}

                  <ImageGalleryModal
                    images={getPrioritizedImages(selectedPeriod.images)}
                    isOpen={galleryImageId !== null}
                    onClose={() => {
                      setGalleryImageId(null);
                      setUrlParams(periodType, selectedPeriod.id, null);
                    }}
                    initialImageId={galleryImageId}
                    onImageChange={(imageId) => {
                      setGalleryImageId(imageId);
                      setUrlParams(periodType, selectedPeriod.id, imageId);
                    }}
                    users={selectedPeriod.users}
                  />

                  {rest && (
                    <div className="markdown-content" style={styles.singleColumn}>
                      <CitedMarkdown content={rest} referencesFrom={selectedPeriod.summary || ""} />
                    </div>
                  )}
                </article>
              );
            })()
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
  signOutButton: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    padding: "15px 16px 0 16px",
    fontSize: "14px",
    fontFamily: '"Inter", sans-serif',
    color: "#666",
    background: "none",
    border: "none",
    cursor: "pointer",
    textAlign: "left" as const,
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
    position: "relative" as const,
  },
  article: {
    paddingTop: "30px",
  },
  singleColumn: {
    maxWidth: "720px",
    margin: "0 auto",
    paddingLeft: "75px",
    paddingRight: "32px",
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
  periodDate: {
    fontSize: "18px",
    color: "#444",
    margin: 0,
    marginTop: "48px",
    fontFamily: '"Inter", sans-serif',
  },
  featuredUsers: {
    fontSize: "16px",
    color: "#555",
    margin: 0,
    marginTop: "24px",
    fontFamily: '"Inter", sans-serif',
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
  twoColumnHeader: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: "24px",
    marginBottom: "32px",
    paddingLeft: "24px",
    paddingRight: "8px",
    minHeight: "70vh",
  },
  overviewWithPadding: {
    paddingTop: "64px",
  },
  centeredPane: {
    display: "flex",
    flexDirection: "column" as const,
    justifyContent: "center",
  },
  fillPane: {
    display: "flex",
    flexDirection: "column" as const,
    height: "100%",
  },
  imageStrip: {
    display: "grid",
    gridTemplateColumns: "repeat(4, 1fr)",
    gap: "0",
    marginBottom: "32px",
    cursor: "pointer",
  },
  featuredImage: {
    width: "100%",
    aspectRatio: "4/3",
    objectFit: "cover" as const,
    borderRadius: "4px",
  },
  stripImage: {
    width: "100%",
    aspectRatio: "4/3",
    objectFit: "cover" as const,
  },
  imageCaption: {
    fontSize: "13px",
    fontStyle: "italic",
    color: "#666",
    marginTop: "8px",
    lineHeight: 1.4,
  },
  stripCaption: {
    fontSize: "13px",
    fontStyle: "italic",
    color: "#666",
    marginTop: "8px",
    lineHeight: 1.4,
    paddingLeft: "12px",
    paddingRight: "12px",
  },
  heroImage: {
    width: "100%",
    height: "50vh",
    objectFit: "cover" as const,
    marginBottom: "8px",
  },

};

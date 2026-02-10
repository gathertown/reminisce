import React, { useState, useEffect, useRef, useCallback } from "react";
import type { ImageRecord, EmojiMap, UsersMap } from "../api";
import { getImageProxyUrl, fetchEmoji } from "../api";
import { getSlackMessageUrl } from "../company";
import MessageCard from "./MessageCard";

interface Props {
  images: ImageRecord[];
  isOpen: boolean;
  onClose: () => void;
  initialImageId?: number | null;
  onImageChange?: (imageId: number | null) => void;
  users?: UsersMap;
}

export default function ImageGalleryModal({ images, isOpen, onClose, initialImageId, onImageChange, users = {} }: Props) {
  const [visibleCount, setVisibleCount] = useState(24);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [emojiMap, setEmojiMap] = useState<EmojiMap>({});
  const [messageExpanded, setMessageExpanded] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  const selectedImage = selectedIndex !== null ? images[selectedIndex] : null;

  useEffect(() => {
    fetchEmoji().then(setEmojiMap);
  }, []);

  const preloadImage = useCallback((index: number): Promise<void> => {
    return new Promise((resolve) => {
      const img = images[index];
      if (!img) {
        resolve();
        return;
      }
      const image = new Image();
      image.onload = () => resolve();
      image.onerror = () => resolve();
      image.src = getImageProxyUrl(img.slack_url);
    });
  }, [images]);

  const goToPrevious = useCallback(async () => {
    if (selectedIndex !== null && selectedIndex > 0) {
      const newIndex = selectedIndex - 1;
      setIsTransitioning(true);
      setMessageExpanded(false);
      await preloadImage(newIndex);
      setSelectedIndex(newIndex);
      onImageChange?.(images[newIndex]?.id ?? null);
      setIsTransitioning(false);
    }
  }, [selectedIndex, preloadImage, images, onImageChange]);

  const goToNext = useCallback(async () => {
    if (selectedIndex !== null && selectedIndex < images.length - 1) {
      const newIndex = selectedIndex + 1;
      setIsTransitioning(true);
      setMessageExpanded(false);
      await preloadImage(newIndex);
      setSelectedIndex(newIndex);
      onImageChange?.(images[newIndex]?.id ?? null);
      setIsTransitioning(false);
    }
  }, [selectedIndex, images, preloadImage, onImageChange]);

  // Touch swipe navigation
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
  }, []);

  const handleTouchEnd = useCallback((e: React.TouchEvent) => {
    if (touchStartX.current === null || touchStartY.current === null) return;
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    const dy = e.changedTouches[0].clientY - touchStartY.current;
    touchStartX.current = null;
    touchStartY.current = null;

    // Only count as horizontal swipe if horizontal distance > 50px and > vertical distance
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) goToNext();
      else goToPrevious();
    }
  }, [goToNext, goToPrevious]);

  // Keyboard navigation
  useEffect(() => {
    if (selectedIndex === null) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") {
        goToPrevious();
      } else if (e.key === "ArrowRight") {
        goToNext();
      } else if (e.key === "Escape") {
        // Close the whole modal instead of going back to grid
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedIndex, goToPrevious, goToNext, onClose]);

  const checkAndLoadMore = useCallback(() => {
    const el = contentRef.current;
    if (!el) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 200) {
      setVisibleCount((prev) => Math.min(prev + 24, images.length));
    }
  }, [images.length]);

  useEffect(() => {
    if (isOpen) {
      setVisibleCount(24);
      // If initialImageId is provided, find its index and open lightbox
      if (initialImageId != null) {
        const idx = images.findIndex(img => img.id === initialImageId);
        setSelectedIndex(idx >= 0 ? idx : null);
      } else {
        setSelectedIndex(null);
      }
      document.body.style.overflow = "hidden";
      // Check if we need to load more after initial render
      setTimeout(checkAndLoadMore, 100);
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [isOpen, initialImageId, images, checkAndLoadMore]);

  // Also check after visibleCount changes in case viewport still not filled
  useEffect(() => {
    if (isOpen) {
      setTimeout(checkAndLoadMore, 100);
    }
  }, [visibleCount, isOpen, checkAndLoadMore]);


  if (!isOpen) return null;

  // If we have a selected image, go directly to lightbox (skip thumbnail grid)
  if (selectedImage) {
    return (
      <div
        style={styles.lightbox}
        onClick={() => {
          if (messageExpanded) {
            setMessageExpanded(false);
          } else {
            onClose();
          }
        }}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        {selectedIndex !== null && selectedIndex > 0 && (
          <button
            style={styles.chevronLeft}
            onClick={(e) => { e.stopPropagation(); goToPrevious(); }}
          >
            ‹
          </button>
        )}
        <img
          src={getImageProxyUrl(selectedImage.slack_url)}
          alt={selectedImage.filename || "Image"}
          style={{
            ...styles.lightboxImage,
            opacity: isTransitioning ? 0.4 : 1,
            transition: "opacity 0.15s ease-out",
          }}
          onClick={(e) => {
            e.stopPropagation();
            if (messageExpanded) {
              setMessageExpanded(false);
            }
          }}
        />
        {selectedIndex !== null && selectedIndex < images.length - 1 && (
          <button
            style={styles.chevronRight}
            onClick={(e) => { e.stopPropagation(); goToNext(); }}
          >
            ›
          </button>
        )}
        {(selectedImage.user_display_name || selectedImage.user_real_name || selectedImage.channel) && (
          <div
            style={styles.lightboxInfoContainer}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={styles.messageCardWrapper}>
              <MessageCard
                key={selectedImage.id}
                msg={{
                  text: selectedImage.message_text || "",
                  display_name: selectedImage.user_display_name,
                  real_name: selectedImage.user_real_name,
                  image_url: selectedImage.user_image_url,
                  channel_id: selectedImage.channel,
                  date: selectedImage.message_date,
                  reactions: selectedImage.reactions,
                }}
                users={users}
                emojiMap={emojiMap}
                onNavigate={() => {
                  if (selectedImage.channel && selectedImage.message_ts) {
                    window.open(getSlackMessageUrl(selectedImage.channel, selectedImage.message_ts), "_blank");
                  }
                }}
                compact
                expanded={messageExpanded}
                onExpandedChange={setMessageExpanded}
                maxExpandedHeight={300}
              />
            </div>
          </div>
        )}
        <span style={styles.imageCounter}>
          {selectedIndex! + 1}/{images.length}
        </span>
        <button
          style={styles.lightboxClose}
          onClick={onClose}
        >
          ✕
        </button>
      </div>
    );
  }

  // Thumbnail grid view (commented out for now)
  return null;

  /* 
  return (
    <div style={styles.overlay} onClick={onClose}>
      <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div style={styles.header}>
          <h2 style={styles.title}>Images ({images.length})</h2>
          <button style={styles.closeButton} onClick={onClose}>
            ✕
          </button>
        </div>

        <div style={styles.content} ref={contentRef} onScroll={handleScroll}>
          <div style={styles.grid}>
            {images.slice(0, visibleCount).map((img) => (
              <div
                key={img.id}
                style={styles.imageWrapper}
                onClick={() => setSelectedIndex(images.indexOf(img))}
              >
                <img
                  src={getImageProxyUrl(img.slack_url)}
                  alt={img.filename || "Image"}
                  style={styles.image}
                  loading="lazy"
                  onError={(e) => {
                    (e.target as HTMLImageElement).style.display = "none";
                  }}
                />
                {img.channel && (
                  <div style={styles.imageLabel}>#{img.channel}</div>
                )}
              </div>
            ))}
          </div>
          {visibleCount < images.length && (
            <div style={styles.loadingMore}>Loading more...</div>
          )}
        </div>
      </div>
    </div>
  );
  */
}

const styles: { [key: string]: React.CSSProperties } = {
  overlay: {
    position: "fixed",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    background: "rgba(0, 0, 0, 0.8)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1000,
  },
  modal: {
    background: "#fff",
    borderRadius: "8px",
    width: "90vw",
    maxWidth: "1200px",
    height: "85vh",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "16px 24px",
    borderBottom: "1px solid #e0e0e0",
  },
  title: {
    fontFamily: '"Inter", sans-serif',
    fontSize: "18px",
    fontWeight: 600,
    color: "#1a1a1a",
    margin: 0,
  },
  closeButton: {
    background: "none",
    border: "none",
    fontSize: "20px",
    cursor: "pointer",
    color: "#666",
    padding: "4px 8px",
  },
  content: {
    flex: 1,
    overflow: "auto",
    padding: "24px",
  },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))",
    gap: "12px",
  },
  imageWrapper: {
    aspectRatio: "1",
    overflow: "hidden",
    borderRadius: "4px",
    background: "#f5f5f5",
    cursor: "pointer",
    position: "relative",
    transition: "transform 0.15s",
  },
  image: {
    width: "100%",
    height: "100%",
    objectFit: "cover",
  },
  imageLabel: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    background: "rgba(0,0,0,0.6)",
    color: "#fff",
    fontSize: "11px",
    padding: "4px 8px",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  loadingMore: {
    textAlign: "center",
    padding: "24px",
    color: "#888",
    fontStyle: "italic",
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
    zIndex: 1001,
  },
  lightboxImage: {
    maxWidth: "90vw",
    maxHeight: "90vh",
    objectFit: "contain",
  },
  lightboxInfoContainer: {
    position: "absolute",
    bottom: "24px",
    left: "50%",
    transform: "translateX(-50%)",
    color: "#fff",
    fontSize: "14px",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: "12px",
    maxWidth: "80vw",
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
    transition: "background 0.15s",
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
    transition: "background 0.15s",
  },
  imageCounter: {
    position: "absolute" as const,
    bottom: "24px",
    right: "24px",
    color: "#fff",
    fontSize: "14px",
    opacity: 0.7,
  },
  messageCardWrapper: {
    minWidth: "400px",
    maxWidth: "500px",
    width: "100%",
  },
  lightboxReactions: {
    display: "flex",
    gap: "8px",
    flexWrap: "wrap",
    justifyContent: "center",
  },
  reaction: {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
    background: "#fff",
    borderRadius: "12px",
    padding: "4px 10px",
  },
  reactionCount: {
    fontSize: "13px",
    color: "#333",
    fontWeight: 500,
  },
  caption: {
    maxWidth: "60vw",
    textAlign: "center",
    background: "rgba(0, 0, 0, 0.8)",
    padding: "12px 20px",
    borderRadius: "6px",
  },
};

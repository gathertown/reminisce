import React, { useState, useEffect, useRef, useCallback } from "react";
import type { ImageRecord } from "../api";
import { getImageProxyUrl } from "../api";

interface Props {
  images: ImageRecord[];
  isOpen: boolean;
  onClose: () => void;
}

export default function ImageGalleryModal({ images, isOpen, onClose }: Props) {
  const [visibleCount, setVisibleCount] = useState(24);
  const [selectedImage, setSelectedImage] = useState<ImageRecord | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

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
      setSelectedImage(null);
      document.body.style.overflow = "hidden";
      // Check if we need to load more after initial render
      setTimeout(checkAndLoadMore, 100);
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [isOpen, checkAndLoadMore]);

  // Also check after visibleCount changes in case viewport still not filled
  useEffect(() => {
    if (isOpen) {
      setTimeout(checkAndLoadMore, 100);
    }
  }, [visibleCount, isOpen, checkAndLoadMore]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 200) {
      setVisibleCount((prev) => Math.min(prev + 24, images.length));
    }
  };

  if (!isOpen) return null;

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
                onClick={() => setSelectedImage(img)}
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

      {selectedImage && (
        <div style={styles.lightbox} onClick={(e) => { e.stopPropagation(); setSelectedImage(null); }}>
          <img
            src={getImageProxyUrl(selectedImage.slack_url)}
            alt={selectedImage.filename || "Image"}
            style={styles.lightboxImage}
            onClick={(e) => e.stopPropagation()}
          />
          <div style={styles.lightboxInfo}>
            {selectedImage.filename && <span>{selectedImage.filename}</span>}
            {selectedImage.channel && <span>#{selectedImage.channel}</span>}
          </div>
          <button
            style={styles.lightboxClose}
            onClick={() => setSelectedImage(null)}
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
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
  lightboxInfo: {
    position: "absolute",
    bottom: "24px",
    left: "50%",
    transform: "translateX(-50%)",
    color: "#fff",
    fontSize: "14px",
    display: "flex",
    gap: "16px",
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
};

import React, { useMemo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { getSlackMessageUrl, getSlidesUrl } from "../company";

interface Props {
  content: string;
  referencesFrom?: string; // Optional: extract references from a different string (e.g., full summary)
}

type SlackCitation = { type: "slack"; channelId: string; ts: string; threadTs?: string };
type SlidesCitation = { type: "slides"; presentationId: string; slideIndex: number };
type Citation = SlackCitation | SlidesCitation;
type CitationMap = Map<string, Citation>;

function parseReferences(content: string): CitationMap {
  const citations: CitationMap = new Map();
  
  // Find the References section
  const refMatch = content.match(/## References\n([\s\S]*?)(?:\n##|$)/);
  if (!refMatch) return citations;
  
  // Parse each reference line
  const lines = refMatch[1].split("\n");
  for (const line of lines) {
    // Slides citation: [N]: slides|presentation_id|slide_index
    const slidesMatch = line.match(/\[(\d+)\]:\s*slides\|([^|\s]+)\|(\d+)/);
    if (slidesMatch) {
      const [, num, presentationId, slideIndex] = slidesMatch;
      citations.set(num, { type: "slides", presentationId, slideIndex: parseInt(slideIndex) });
      continue;
    }
    
    // Slack citation: [N]: channel_id|message_ts or [N]: channel_id|message_ts|thread_ts
    const slackMatch = line.match(/\[(\d+)\]:\s*([^|\s]+)\|([^|\s]+)(?:\|(\S+))?/);
    if (slackMatch) {
      const [, num, channelId, ts, threadTs] = slackMatch;
      citations.set(num, { type: "slack", channelId, ts, threadTs });
    }
  }
  
  return citations;
}

function removeReferencesSection(content: string): string {
  // Remove the References section from the displayed content
  return content.replace(/\n## References\n[\s\S]*$/, "");
}

function renderTextWithCitations(
  text: string,
  citations: CitationMap
): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  
  // Match [N] patterns
  const regex = /\[(\d+)\]/g;
  let match;
  
  while ((match = regex.exec(text)) !== null) {
    // Add text before the citation
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    
    const citationNum = match[1];
    const citation = citations.get(citationNum);
    
    if (citation) {
      if (citation.type === "slides") {
        parts.push(
          <a
            key={`${match.index}-${citationNum}`}
            href={getSlidesUrl(citation.presentationId, citation.slideIndex)}
            target="_blank"
            rel="noopener noreferrer"
            style={styles.slidesCitation}
            title={`View slide ${citation.slideIndex + 1}`}
          >
            [{citationNum}]
          </a>
        );
      } else {
        parts.push(
          <a
            key={`${match.index}-${citationNum}`}
            href={getSlackMessageUrl(citation.channelId, citation.ts, citation.threadTs)}
            target="_blank"
            rel="noopener noreferrer"
            style={styles.citation}
            title={`View in Slack: #${citation.channelId}`}
          >
            [{citationNum}]
          </a>
        );
      }
    } else {
      // Citation not found in references, render as plain text
      parts.push(`[${citationNum}]`);
    }
    
    lastIndex = match.index + match[0].length;
  }
  
  // Add remaining text
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  
  return parts;
}

export default function CitedMarkdown({ content, referencesFrom }: Props) {
  const citations = useMemo(() => parseReferences(referencesFrom || content), [referencesFrom, content]);
  const cleanContent = useMemo(() => removeReferencesSection(content), [content]);
  
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        hr: () => null,
        del: ({ children }) => <>~{children}~</>,
        text: ({ children }) => {
          if (typeof children === "string") {
            return <>{renderTextWithCitations(children, citations)}</>;
          }
          return <>{children}</>;
        },
        p: ({ children }) => {
          const processChildren = (nodes: React.ReactNode): React.ReactNode[] => {
            return React.Children.toArray(nodes).flatMap((child) => {
              if (typeof child === "string") {
                return renderTextWithCitations(child, citations);
              }
              return child;
            });
          };
          return <p>{processChildren(children)}</p>;
        },
        li: ({ children }) => {
          const processChildren = (nodes: React.ReactNode): React.ReactNode[] => {
            return React.Children.toArray(nodes).flatMap((child) => {
              if (typeof child === "string") {
                return renderTextWithCitations(child, citations);
              }
              return child;
            });
          };
          return <li>{processChildren(children)}</li>;
        },
        strong: ({ children }) => {
          const processChildren = (nodes: React.ReactNode): React.ReactNode[] => {
            return React.Children.toArray(nodes).flatMap((child) => {
              if (typeof child === "string") {
                return renderTextWithCitations(child, citations);
              }
              return child;
            });
          };
          return <strong>{processChildren(children)}</strong>;
        },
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
      {cleanContent}
    </ReactMarkdown>
  );
}

const styles: { [key: string]: React.CSSProperties } = {
  citation: {
    color: "#1264a3",
    textDecoration: "none",
    fontSize: "0.85em",
    fontWeight: 500,
    padding: "0 2px",
    borderRadius: "2px",
    backgroundColor: "#e8f4fd",
    marginLeft: "1px",
    marginRight: "1px",
  },
  slidesCitation: {
    color: "#1a73e8",
    textDecoration: "none",
    fontSize: "0.85em",
    fontWeight: 500,
    padding: "0 2px",
    borderRadius: "2px",
    backgroundColor: "#e8f0fe",
    marginLeft: "1px",
    marginRight: "1px",
  },
};

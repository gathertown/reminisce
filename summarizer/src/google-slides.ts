import { readFile, writeFile, mkdir } from "fs/promises";
import path from "path";
import sharp from "sharp";
import { createHash } from "crypto";

const SLIDES_API_BASE = "https://slides.googleapis.com/v1";
const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";

const SLIDES_MIME_TYPE = "application/vnd.google-apps.presentation";
const DOCS_MIME_TYPE = "application/vnd.google-apps.document";

export interface GoogleCredentials {
  access_token: string;
  refresh_token?: string;
  token_type?: string;
  expiry_date?: number;
}

export interface PresentationMetadata {
  id: string;
  title: string;
  owner_email: string | null;
  created_time: string | null;
  modified_time: string | null;
  web_view_link: string | null;
  page_width_pt: number;
  page_height_pt: number;
}

export interface SlideData {
  slide_object_id: string;
  slide_index: number;
  extracted_text: string;
  extracted_markdown: string;
  speaker_notes_text: string;
}

export interface SlideImage {
  data: Buffer;
  mimeType: string;
  sha256: string;
}

function getAccessToken(): string {
  const token = process.env.GOOGLE_ACCESS_TOKEN;
  if (!token) {
    throw new Error(
      "GOOGLE_ACCESS_TOKEN environment variable not set.\n" +
        "Get a token from: https://developers.google.com/oauthplayground/\n" +
        "Select scopes: presentations.readonly and drive.metadata.readonly"
    );
  }
  return token;
}

async function fetchWithAuth(url: string): Promise<Response> {
  const token = getAccessToken();
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (response.status === 401) {
    throw new Error(
      "Google API authentication failed. Your access token may have expired.\n" +
        "Get a new token from: https://developers.google.com/oauthplayground/"
    );
  }

  return response;
}

export async function fetchPresentationMetadata(presentationId: string): Promise<PresentationMetadata> {
  const slidesUrl = `${SLIDES_API_BASE}/presentations/${presentationId}`;
  const slidesResponse = await fetchWithAuth(slidesUrl);

  if (!slidesResponse.ok) {
    throw new Error(`Failed to fetch presentation: ${slidesResponse.status} ${slidesResponse.statusText}`);
  }

  const presentation = await slidesResponse.json();

  const driveUrl = `${DRIVE_API_BASE}/files/${presentationId}?fields=owners,createdTime,modifiedTime,webViewLink,lastModifyingUser&supportsAllDrives=true`;
  const driveResponse = await fetchWithAuth(driveUrl);

  let driveMetadata: any = {};
  if (driveResponse.ok) {
    driveMetadata = await driveResponse.json();
  } else {
    const errorText = await driveResponse.text();
    console.warn(`  Warning: Could not fetch Drive metadata: ${driveResponse.status} ${errorText.slice(0, 100)}`);
  }

  const pageSize = presentation.pageSize || {};
  const width = pageSize.width?.magnitude || 0;
  const height = pageSize.height?.magnitude || 0;
  const widthUnit = pageSize.width?.unit || "PT";
  const heightUnit = pageSize.height?.unit || "PT";

  const widthPt = widthUnit === "EMU" ? width / 12700 : width;
  const heightPt = heightUnit === "EMU" ? height / 12700 : height;

  const ownerEmail = 
    driveMetadata.owners?.[0]?.emailAddress || 
    driveMetadata.lastModifyingUser?.emailAddress || 
    null;

  return {
    id: presentationId,
    title: presentation.title || "Untitled",
    owner_email: ownerEmail,
    created_time: driveMetadata.createdTime || null,
    modified_time: driveMetadata.modifiedTime || null,
    web_view_link: driveMetadata.webViewLink || null,
    page_width_pt: widthPt,
    page_height_pt: heightPt,
  };
}

export async function fetchPresentationSlides(presentationId: string): Promise<SlideData[]> {
  const url = `${SLIDES_API_BASE}/presentations/${presentationId}`;
  const response = await fetchWithAuth(url);

  if (!response.ok) {
    throw new Error(`Failed to fetch presentation: ${response.status} ${response.statusText}`);
  }

  const presentation = await response.json();
  const slides: SlideData[] = [];

  for (let i = 0; i < (presentation.slides?.length || 0); i++) {
    const slide = presentation.slides[i];
    const extracted = extractSlideText(slide);
    const markdown = extractSlideMarkdown(slide);
    const notes = extractSpeakerNotes(slide);

    slides.push({
      slide_object_id: slide.objectId,
      slide_index: i,
      extracted_text: extracted,
      extracted_markdown: markdown,
      speaker_notes_text: notes,
    });
  }

  return slides;
}

function extractTextFromTextElements(textElements: any[]): string {
  if (!textElements) return "";

  return textElements
    .map((el: any) => el.textRun?.content || "")
    .join("")
    .trim();
}

function extractSlideText(slide: any): string {
  const texts: string[] = [];

  for (const element of slide.pageElements || []) {
    if (element.shape?.text?.textElements) {
      const text = extractTextFromTextElements(element.shape.text.textElements);
      if (text) texts.push(text);
    }

    if (element.table) {
      for (const row of element.table.tableRows || []) {
        for (const cell of row.tableCells || []) {
          const text = extractTextFromTextElements(cell.text?.textElements);
          if (text) texts.push(text);
        }
      }
    }
  }

  return texts.join("\n").trim();
}

function extractSlideMarkdown(slide: any): string {
  const sections: string[] = [];
  let isFirstText = true;

  for (const element of slide.pageElements || []) {
    if (element.shape?.text?.textElements) {
      const text = extractTextFromTextElements(element.shape.text.textElements);
      if (!text) continue;

      if (isFirstText && text.length < 100) {
        sections.push(`# ${text}`);
        isFirstText = false;
      } else {
        const lines = text.split("\n").filter((l: string) => l.trim());
        for (const line of lines) {
          if (line.startsWith("•") || line.startsWith("-") || line.startsWith("*")) {
            sections.push(line);
          } else if (line.match(/^\d+\./)) {
            sections.push(line);
          } else {
            sections.push(`- ${line}`);
          }
        }
        isFirstText = false;
      }
    }

    if (element.table) {
      const rows: string[][] = [];
      for (const row of element.table.tableRows || []) {
        const cells: string[] = [];
        for (const cell of row.tableCells || []) {
          const text = extractTextFromTextElements(cell.text?.textElements);
          cells.push(text.replace(/\n/g, " ").trim());
        }
        rows.push(cells);
      }

      if (rows.length > 0) {
        const colCount = Math.max(...rows.map((r) => r.length));
        const header = `| ${rows[0].join(" | ")} |`;
        const separator = `| ${Array(colCount).fill("---").join(" | ")} |`;
        const body = rows
          .slice(1)
          .map((r) => `| ${r.join(" | ")} |`)
          .join("\n");
        sections.push(`\n${header}\n${separator}\n${body}\n`);
      }
    }
  }

  return sections.join("\n").trim();
}

function extractSpeakerNotes(slide: any): string {
  const notesPage = slide.slideProperties?.notesPage;
  if (!notesPage) return "";

  for (const element of notesPage.pageElements || []) {
    if (element.shape?.shapeType === "TEXT_BOX" && element.shape?.text?.textElements) {
      const text = extractTextFromTextElements(element.shape.text.textElements);
      if (text) return text;
    }
  }

  return "";
}

export async function fetchSlideThumbnail(
  presentationId: string,
  slideObjectId: string
): Promise<{ contentUrl: string }> {
  const url = `${SLIDES_API_BASE}/presentations/${presentationId}/pages/${slideObjectId}/thumbnail?thumbnailProperties.mimeType=PNG&thumbnailProperties.thumbnailSize=LARGE`;

  const response = await fetchWithAuth(url);

  if (!response.ok) {
    throw new Error(`Failed to fetch thumbnail: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();
  return { contentUrl: data.contentUrl };
}

export async function downloadAndProcessThumbnail(contentUrl: string): Promise<SlideImage> {
  const response = await fetch(contentUrl);

  if (!response.ok) {
    throw new Error(`Failed to download thumbnail: ${response.status}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  let buffer = Buffer.from(arrayBuffer);

  buffer = await sharp(buffer).png().toBuffer();

  const sha256 = createHash("sha256").update(buffer).digest("hex");

  return {
    data: buffer,
    mimeType: "image/png",
    sha256,
  };
}

export async function saveSlideImage(
  presentationId: string,
  slideIndex: number,
  imageData: Buffer
): Promise<string> {
  const slidesDir = path.join(import.meta.dir, "../../data/slides", presentationId);
  await mkdir(slidesDir, { recursive: true });

  const imagePath = path.join(slidesDir, `${slideIndex}.png`);
  await writeFile(imagePath, imageData);

  return imagePath;
}

export function extractPresentationIdFromUrl(url: string): string {
  const patterns = [
    /\/presentation\/d\/([a-zA-Z0-9_-]+)/,
    /\/d\/([a-zA-Z0-9_-]+)/,
    /^([a-zA-Z0-9_-]+)$/,
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) return match[1];
  }

  throw new Error(`Could not extract presentation ID from: ${url}`);
}

export function extractFolderIdFromUrl(url: string): string {
  const patterns = [
    /\/folders\/([a-zA-Z0-9_-]+)/,
    /^([a-zA-Z0-9_-]+)$/,
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) return match[1];
  }

  throw new Error(`Could not extract folder ID from: ${url}`);
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
}

export type DriveFileType = "presentation" | "document";

export async function listFilesInFolder(
  folderId: string,
  fileTypes: DriveFileType[],
  recursive: boolean = false
): Promise<DriveFile[]> {
  const files: DriveFile[] = [];
  const foldersToProcess: string[] = [folderId];

  const mimeTypes = new Set<string>();
  if (fileTypes.includes("presentation")) mimeTypes.add(SLIDES_MIME_TYPE);
  if (fileTypes.includes("document")) mimeTypes.add(DOCS_MIME_TYPE);

  while (foldersToProcess.length > 0) {
    const currentFolderId = foldersToProcess.pop()!;
    let pageToken: string | undefined;

    do {
      const query = `'${currentFolderId}' in parents and trashed = false`;
      let url = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(query)}&fields=nextPageToken,files(id,name,mimeType,modifiedTime)&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true`;

      if (pageToken) {
        url += `&pageToken=${pageToken}`;
      }

      const response = await fetchWithAuth(url);

      if (!response.ok) {
        throw new Error(`Failed to list folder contents: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();

      for (const file of data.files || []) {
        if (mimeTypes.has(file.mimeType)) {
          files.push({
            id: file.id,
            name: file.name,
            mimeType: file.mimeType,
            modifiedTime: file.modifiedTime,
          });
        } else if (file.mimeType === "application/vnd.google-apps.folder") {
          if (recursive) {
            console.log(`  Found subfolder: ${file.name}`);
            foldersToProcess.push(file.id);
          }
        }
      }

      pageToken = data.nextPageToken;
    } while (pageToken);
  }

  return files;
}

export async function listPresentationsInFolder(
  folderId: string,
  recursive: boolean = false
): Promise<DriveFile[]> {
  return listFilesInFolder(folderId, ["presentation"], recursive);
}

export async function listDocsInFolder(
  folderId: string,
  recursive: boolean = false
): Promise<DriveFile[]> {
  return listFilesInFolder(folderId, ["document"], recursive);
}

export interface DocMetadata {
  id: string;
  title: string;
  owner_email: string | null;
  created_time: string | null;
  modified_time: string | null;
  web_view_link: string | null;
}

export async function fetchDocMetadata(docId: string): Promise<DocMetadata> {
  const driveUrl = `${DRIVE_API_BASE}/files/${docId}?fields=id,name,owners,createdTime,modifiedTime,webViewLink&supportsAllDrives=true`;
  const response = await fetchWithAuth(driveUrl);

  if (!response.ok) {
    throw new Error(`Failed to fetch doc metadata: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();

  return {
    id: docId,
    title: data.name || "Untitled",
    owner_email: data.owners?.[0]?.emailAddress || null,
    created_time: data.createdTime || null,
    modified_time: data.modifiedTime || null,
    web_view_link: data.webViewLink || null,
  };
}

export async function exportDocAsHtml(docId: string): Promise<string> {
  const url = `${DRIVE_API_BASE}/files/${docId}/export?mimeType=text/html&supportsAllDrives=true`;
  const response = await fetchWithAuth(url);

  if (!response.ok) {
    throw new Error(`Failed to export doc as HTML: ${response.status} ${response.statusText}`);
  }

  return response.text();
}

export async function exportDocAsPlainText(docId: string): Promise<string> {
  const url = `${DRIVE_API_BASE}/files/${docId}/export?mimeType=text/plain&supportsAllDrives=true`;
  const response = await fetchWithAuth(url);

  if (!response.ok) {
    throw new Error(`Failed to export doc as plain text: ${response.status} ${response.statusText}`);
  }

  return response.text();
}

export function htmlToMarkdown(html: string): string {
  let md = html;

  md = md.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "");
  md = md.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "");

  md = md.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, "\n# $1\n");
  md = md.replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, "\n## $1\n");
  md = md.replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, "\n### $1\n");
  md = md.replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, "\n#### $1\n");
  md = md.replace(/<h5[^>]*>([\s\S]*?)<\/h5>/gi, "\n##### $1\n");
  md = md.replace(/<h6[^>]*>([\s\S]*?)<\/h6>/gi, "\n###### $1\n");

  md = md.replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, "**$1**");
  md = md.replace(/<b[^>]*>([\s\S]*?)<\/b>/gi, "**$1**");
  md = md.replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, "*$1*");
  md = md.replace(/<i[^>]*>([\s\S]*?)<\/i>/gi, "*$1*");
  md = md.replace(/<u[^>]*>([\s\S]*?)<\/u>/gi, "_$1_");
  md = md.replace(/<s[^>]*>([\s\S]*?)<\/s>/gi, "~~$1~~");
  md = md.replace(/<strike[^>]*>([\s\S]*?)<\/strike>/gi, "~~$1~~");

  md = md.replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, "[$2]($1)");

  md = md.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, "- $1\n");
  md = md.replace(/<\/?[ou]l[^>]*>/gi, "\n");

  md = md.replace(/<br\s*\/?>/gi, "\n");
  md = md.replace(/<\/p>/gi, "\n\n");
  md = md.replace(/<p[^>]*>/gi, "");

  md = md.replace(/<hr\s*\/?>/gi, "\n---\n");

  md = md.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, content) => {
    return content
      .split("\n")
      .map((line: string) => `> ${line}`)
      .join("\n");
  });

  md = md.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, "`$1`");
  md = md.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, "\n```\n$1\n```\n");

  md = md.replace(/<[^>]+>/g, "");

  md = md.replace(/&nbsp;/g, " ");
  md = md.replace(/&amp;/g, "&");
  md = md.replace(/&lt;/g, "<");
  md = md.replace(/&gt;/g, ">");
  md = md.replace(/&quot;/g, '"');
  md = md.replace(/&#39;/g, "'");

  md = md.replace(/\n{3,}/g, "\n\n");
  md = md.trim();

  return md;
}

export function extractDocIdFromUrl(url: string): string {
  const patterns = [
    /\/document\/d\/([a-zA-Z0-9_-]+)/,
    /\/d\/([a-zA-Z0-9_-]+)/,
    /^([a-zA-Z0-9_-]+)$/,
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) return match[1];
  }

  throw new Error(`Could not extract document ID from: ${url}`);
}

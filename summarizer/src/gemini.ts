import sharp from "sharp";

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
const SLACK_TOKEN = process.env.SLACK_TOKEN;

const MODEL = "gemini-2.5-flash-lite";
const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

const SYSTEM_PROMPT = `You are describing images from Gather, a virtual office platform where remote teams collaborate. Gather provides a 2D virtual workspace where people move avatars around and have video calls when near each other.

Common image types:
- Screenshots of Gather spaces (2D overhead view, pixel-art avatars)
- Video call screenshots showing team members
- Screen shares of code, dashboards, presentations
- Product mockups and design iterations
- Memes, GIFs, celebratory images
- Charts, graphs, metrics dashboards
- Whiteboard sketches and diagrams

Your goal is to write a description that allows someone who cannot see the image to understand why it was posted in the conversation. Use the thread context (if provided) to inform your description.

Provide a concise description (1-3 sentences) capturing:
1. What the image shows
2. Any visible text (transcribe if useful for understanding the image)
3. Why this image was likely shared in this context

Focus on information useful for searching later. Be factual.`;

export async function fetchSlackImage(url: string): Promise<{ data: ArrayBuffer; mimeType: string }> {
  if (!SLACK_TOKEN) {
    throw new Error("SLACK_TOKEN environment variable not set");
  }

  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${SLACK_TOKEN}`,
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch image: ${response.status} ${response.statusText}`);
  }

  const contentType = response.headers.get("content-type") || "image/png";
  const data = await response.arrayBuffer();

  return { data, mimeType: contentType };
}

async function convertGifToPng(imageBytes: ArrayBuffer): Promise<Buffer> {
  return sharp(Buffer.from(imageBytes), { animated: false })
    .png()
    .toBuffer();
}

export async function describeImage(
  imageBytes: ArrayBuffer,
  mimeType: string,
  filename: string,
  threadContext?: string
): Promise<string> {
  if (!GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY or GOOGLE_API_KEY environment variable not set");
  }

  let imageBuffer = Buffer.from(imageBytes);
  let finalMimeType = mimeType;

  // Convert GIFs to PNG (extract first frame)
  if (mimeType === "image/gif" || filename.toLowerCase().endsWith(".gif")) {
    imageBuffer = await convertGifToPng(imageBytes);
    finalMimeType = "image/png";
  }

  const base64Image = imageBuffer.toString("base64");

  let prompt = `${SYSTEM_PROMPT}\n\nFilename: ${filename}`;
  if (threadContext) {
    prompt += `\n\n${threadContext}`;
  }
  prompt += "\n\nDescribe this image:";

  const response = await fetch(
    `${BASE_URL}/models/${MODEL}:generateContent?key=${GEMINI_API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              { inline_data: { mime_type: finalMimeType, data: base64Image } },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 256,
        },
      }),
    }
  );

  if (response.status === 429) {
    const error = new Error("Rate limited");
    (error as any).status = 429;
    throw error;
  }

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Gemini API error: ${response.status} ${response.statusText} - ${errorBody}`);
  }

  const result = await response.json();
  const text = result.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error("No text in Gemini response");
  }

  return text.trim();
}

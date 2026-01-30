import { DB_PATH } from "./db";
import { COMPANY } from "./company";

// Shared guidelines used by both summary generation and alignment
export const SUMMARY_GUIDELINES = `
## Output Format

Your summary should be structured for a coffee table book retrospective of ${COMPANY.name}'s history.

### 1. Overview
The Overview should read like a chapter introduction. Capture the 2-4 most important headlines for that month—no more. It should be crisp and focused, reflecting what ${COMPANY.name} considered most important that period (as evidenced by company-wide presentations if available, or major Slack activity). **Citations are encouraged in the Overview.**

**AVOID** simplistic openings like "Month X was a pivotal/transformative/defining month for ${COMPANY.name}..." — this pattern becomes repetitive when reading multiple chapters. Instead, vary your openings:
- Lead with the most important event: "Gather closed its Series A..."
- Lead with a theme: "Infrastructure scaling dominated February as..."
- Lead with tension: "A major outage tested the team's resilience..."
- Lead with a number: "Fifteen thousand simulated users. $342K revenue. December proved..."

### 2. Key Events
Follow with a flat bulleted list (avoid nested bullets unless truly necessary) of all key events, decisions, debates, milestones, and memorable moments. Each bullet should follow this format:

- **One-sentence summary of the item in bold.** A few sentences of prose elaborating on what happened, who was involved, and any relevant context or outcomes. Feel free to include a block-quoted memorable quote after the prose if relevant.

### 3. Citations
**CRITICAL**: Use numbered references like \`[1]\`, \`[2]\`, \`[3]\` **in the text only**. The full citation details go in the **References section at the end**.

**WRONG** (do NOT do this): \`[slides|1abc123|5]\` or \`[general|1234567.890]\` inline
**CORRECT**: \`[1]\` in text, then \`[1]: slides|1abc123|5\` in References section

Citation formats in References section:
- Slack messages: \`[N]: channel_id|message_ts\` or \`[N]: channel_id|message_ts|thread_ts\`
- Presentation slides: \`[N]: slides|PRESENTATION_ID|SLIDE_INDEX\`

Example in text: "The team shipped the new feature [1] and celebrated the milestone [2]."

Example References section:
\`\`\`
## References
[1]: general|1596144910.000100
[2]: slides|1YnNk8ymOxp5VSbZSStx9R2rLXq1roQwfbkpDn0vi1jo|5
\`\`\`

**Prefer Slack citations over slides citations** when both are available for the same content.

### 4. Inline Images
When an image adds to the narrative, include it inline:
\`![description](/slack-image/FILE_ID)\`

Only include images that genuinely enhance understanding—don't add images just for decoration.

## Topics to Cover
- Business & Growth: Revenue milestones, customer wins, sales pipeline, partnerships
- Team & Hiring: New hires, departures, team dynamics, org changes  
- Product & Engineering: Features shipped, bugs fixed, technical decisions, outages
- Culture & Fun: Team activities, inside jokes, memorable moments
- Strategic Discussions: Important decisions, pivots, long-term planning

## Important Guidelines
- **Do not include any preamble or meta-commentary** like "Now I will summarize" or "Here is the summary" - just output the summary directly
- **Avoid explicitly mentioning "All Hands" or "the All Hands presentation"** in the prose. If something was announced, just state what happened and cite it—the citation provides the source.
- **CRITICAL: Never hallucinate or invent people's names.** If you see a Slack user ID like "U01234ABC", you MUST query the users table to get the real name. If you cannot find a name, use a description like "a team member" or "an engineer" instead of guessing. Do NOT make up plausible-sounding names.
- **Verify all names before including them.** Query: \`sqlite3 "${DB_PATH}" "SELECT real_name, display_name FROM users WHERE id = 'USER_ID'"\`
- Include specific names, numbers, dates, and direct quotes when relevant—but only names you have verified from the database
`;

export const SUMMARY_PROMPT_TEMPLATE = `You are analyzing a Slack export from ${COMPANY.name} (${COMPANY.description}).

Your task is to write a comprehensive summary of what happened during a specific time period.

## Time Period
{PERIOD_LABEL} ({START_DATE} to {END_DATE})

## Database Location
All Slack data has been imported into a SQLite database at:
${DB_PATH}

## Database Schema

\`\`\`sql
-- Users table
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT,
  real_name TEXT,
  display_name TEXT,
  email TEXT,
  is_bot INTEGER DEFAULT 0,
  is_admin INTEGER DEFAULT 0,
  deleted INTEGER DEFAULT 0
);

-- Channels table (includes DMs, group DMs, private channels)
CREATE TABLE channels (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,  -- 'channel', 'group', 'dm', 'mpim'
  is_archived INTEGER DEFAULT 0,
  created INTEGER,
  creator TEXT,
  topic TEXT,
  purpose TEXT
);

-- Messages table
CREATE TABLE messages (
  id INTEGER PRIMARY KEY,
  channel_id TEXT NOT NULL,
  user_id TEXT,
  ts TEXT NOT NULL,
  date TEXT NOT NULL,  -- YYYY-MM-DD format
  text TEXT,
  thread_ts TEXT,
  reply_count INTEGER DEFAULT 0,
  has_files INTEGER DEFAULT 0
);

-- Files/attachments table
CREATE TABLE files (
  id TEXT PRIMARY KEY,
  message_id INTEGER,
  channel_id TEXT,
  message_ts TEXT,
  name TEXT,
  filetype TEXT,
  url_private TEXT
);
\`\`\`

## Useful Queries

Get messages for a date range:
\`\`\`bash
sqlite3 "${DB_PATH}" "SELECT u.real_name, m.text FROM messages m LEFT JOIN users u ON m.user_id = u.id WHERE m.date >= '{START_DATE}' AND m.date <= '{END_DATE}' ORDER BY m.ts"
\`\`\`

Get messages from a specific channel:
\`\`\`bash
sqlite3 "${DB_PATH}" "SELECT u.real_name, m.text FROM messages m JOIN channels c ON m.channel_id = c.id LEFT JOIN users u ON m.user_id = u.id WHERE c.name = 'general' AND m.date >= '{START_DATE}' AND m.date <= '{END_DATE}'"
\`\`\`

Get active channels in period:
\`\`\`bash
sqlite3 "${DB_PATH}" "SELECT c.name, c.type, COUNT(*) as msg_count FROM messages m JOIN channels c ON m.channel_id = c.id WHERE m.date >= '{START_DATE}' AND m.date <= '{END_DATE}' GROUP BY c.id ORDER BY msg_count DESC"
\`\`\`

Get most active users:
\`\`\`bash
sqlite3 "${DB_PATH}" "SELECT u.real_name, COUNT(*) as msg_count FROM messages m JOIN users u ON m.user_id = u.id WHERE m.date >= '{START_DATE}' AND m.date <= '{END_DATE}' GROUP BY u.id ORDER BY msg_count DESC LIMIT 20"
\`\`\`

Get files shared in period:
\`\`\`bash
sqlite3 "${DB_PATH}" "SELECT f.name, f.filetype, c.name as channel FROM files f JOIN messages m ON f.message_id = m.id JOIN channels c ON m.channel_id = c.id WHERE m.date >= '{START_DATE}' AND m.date <= '{END_DATE}'"
\`\`\`

## Google Slides Presentations

Company-wide presentations (e.g., All Hands) are also available in the database:

\`\`\`sql
-- Presentations table
CREATE TABLE google_presentations (
  id TEXT PRIMARY KEY,
  title TEXT,
  owner_email TEXT,
  created_time TEXT,
  modified_time TEXT
);

-- Individual slides with extracted text and AI-generated descriptions
CREATE TABLE google_slides (
  id INTEGER PRIMARY KEY,
  presentation_id TEXT,
  slide_index INTEGER,
  extracted_text TEXT,
  extracted_markdown TEXT,
  speaker_notes_text TEXT,
  vision_description TEXT  -- AI description of visual layout, charts, meaning
);
\`\`\`

**Useful queries:**
\`\`\`bash
# List presentations for this period
sqlite3 "${DB_PATH}" "SELECT id, title, created_time FROM google_presentations WHERE created_time >= '{START_DATE}' AND created_time < '{END_DATE}' ORDER BY created_time"

# Get slides from a presentation
sqlite3 "${DB_PATH}" "SELECT slide_index, extracted_markdown, vision_description FROM google_slides WHERE presentation_id = 'PRES_ID' ORDER BY slide_index"
\`\`\`

Use presentations to understand ${COMPANY.name}'s priorities and what was emphasized company-wide. The Overview should reflect these priorities.

${SUMMARY_GUIDELINES}

## Exploration Instructions

- Query both Slack and presentations to understand what happened
- Start by checking which channels were active and what presentations exist
- Focus on public channels like 'general', 'founders', 'low-fidelity', 'bugs', 'product', etc.
- Check presentations for company priorities and major announcements
- **Large channels may have hundreds or thousands of messages.** Use LIMIT and OFFSET to paginate through messages and build a complete picture of the month.
- Begin exploring the data, then output only the final summary`;

export function buildPrompt(periodLabel: string, startDate: string, endDate: string): string {
  return SUMMARY_PROMPT_TEMPLATE
    .replace(/{PERIOD_LABEL}/g, periodLabel)
    .replace(/{START_DATE}/g, startDate)
    .replace(/{END_DATE}/g, endDate);
}

export const TITLE_PROMPT_TEMPLATE = `You are writing chapter titles for ${COMPANY.titleContext}. Given a summary of what happened during a specific time period, write an evocative chapter title that captures the essence of that period.

## Time Period
{PERIOD_LABEL}

## Summary
{SUMMARY}

## Guidelines
- Write a single chapter title, 3-8 words
- Reference the most significant event, preferring topics in this order:
  1. Changes in values or high-level focus
  2. Strategic or company-wide execution changes
  3. Product launches and changes in usage
  4. Technical changes
  (Unless a lower-ranked item is clearly the dominant story for that month)
- Take inspiration from the chapter titles of The Hobbit—descriptive, evocative, sometimes whimsical
- Do NOT include the date/month in the title
- Output ONLY the chapter title, nothing else`;

export function buildTitlePrompt(periodLabel: string, summary: string): string {
  return TITLE_PROMPT_TEMPLATE
    .replace(/{PERIOD_LABEL}/g, periodLabel)
    .replace(/{SUMMARY}/g, summary);
}

export const IMAGE_SELECTION_PROMPT_TEMPLATE = `You are selecting representative images for a chapter of ${COMPANY.titleContext}.

## Time Period
{PERIOD_LABEL} ({START_DATE} to {END_DATE})

## Chapter Summary
{SUMMARY}

## Database Location
All Slack data has been imported into a SQLite database at:
${DB_PATH}

## Database Schema

\`\`\`sql
-- Files table with AI-generated descriptions
CREATE TABLE files (
  id TEXT PRIMARY KEY,
  message_id INTEGER,
  channel_id TEXT,        -- Note: this contains the channel NAME, not ID
  message_ts TEXT,
  name TEXT,
  filetype TEXT,
  url_private TEXT,
  description TEXT,       -- AI-generated description of the image
  description_error TEXT
);

-- Messages table
CREATE TABLE messages (
  id INTEGER PRIMARY KEY,
  channel_id TEXT NOT NULL,
  user_id TEXT,
  ts TEXT NOT NULL,
  date TEXT NOT NULL,
  text TEXT,
  thread_ts TEXT,
  reply_count INTEGER DEFAULT 0
);

-- Reactions table (for gauging engagement)
CREATE TABLE reactions (
  id INTEGER PRIMARY KEY,
  message_id INTEGER NOT NULL,
  emoji TEXT NOT NULL,
  user_id TEXT NOT NULL
);

-- Users table
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT,
  real_name TEXT,
  display_name TEXT
);
\`\`\`

## Useful Queries

Get images with descriptions and reaction counts for this period:
\`\`\`bash
sqlite3 "${DB_PATH}" "SELECT f.id, f.name, f.channel_id, f.description, COUNT(r.id) as reactions FROM files f JOIN messages m ON f.message_id = m.id LEFT JOIN reactions r ON r.message_id = m.id WHERE f.description IS NOT NULL AND m.date >= '{START_DATE}' AND m.date < '{END_DATE}' GROUP BY f.id ORDER BY reactions DESC LIMIT 50"
\`\`\`

Get thread context for an image (to understand why it was posted):
\`\`\`bash
sqlite3 "${DB_PATH}" "SELECT u.display_name, m.text FROM messages m LEFT JOIN users u ON m.user_id = u.id WHERE m.thread_ts = (SELECT thread_ts FROM messages WHERE id = FILE_MESSAGE_ID) ORDER BY m.ts LIMIT 10"
\`\`\`

Get images from specific channels:
\`\`\`bash
sqlite3 "${DB_PATH}" "SELECT f.id, f.name, f.description FROM files f JOIN messages m ON f.message_id = m.id WHERE f.channel_id = 'general' AND f.description IS NOT NULL AND m.date >= '{START_DATE}' AND m.date < '{END_DATE}'"
\`\`\`

## Selection Guidelines

Select exactly 5 images that best represent the headlines and key events from this period's summary.

**Constraints:**
- At most 2 images may be from social/casual channels (low-fidelity, social-*, watercooler, random)
- The remaining 3+ images should represent strategy, direction, product launches, or significant company events
- Prioritize images that are likely to be colorful and visually interesting (product screenshots, celebrations, team photos over plain text screenshots)
- Images with more reactions often indicate higher significance to the team

**Process:**
1. Read the summary to identify the key headlines and events
2. Query images from this period, starting with high-reaction images
3. For promising images, check thread context to understand their significance
4. Match images to specific events mentioned in the summary
5. Ensure diversity: different events, different channels, visual variety

## Output Format

Output ONLY a JSON array of exactly 5 objects, in order of prominence (most important first). Each object should have:
- \`id\`: The file ID
- \`caption\`: A caption suitable for a retrospective coffee table book (1-2 sentences, evocative, provides context for someone flipping through the book)

\`\`\`json
[
  {"id": "F01ABC123", "caption": "The team celebrates crossing $100K in revenue with a virtual champagne toast."},
  {"id": "F02DEF456", "caption": "${COMPANY.exampleCaption}"},
  ...
]
\`\`\`

Caption guidelines:
- Write in past tense, as if describing a historical moment
- Include specific context (what milestone, what feature, who was involved if notable)
- Evocative but factual—this is an archival document
- Don't start every caption with "The team..." - vary your sentence structure

Do not include any explanation or commentary—just the JSON array.`;

export function buildImageSelectionPrompt(
  periodLabel: string,
  startDate: string,
  endDate: string,
  summary: string,
  additionalInstructions?: string
): string {
  let prompt = IMAGE_SELECTION_PROMPT_TEMPLATE
    .replace(/{PERIOD_LABEL}/g, periodLabel)
    .replace(/{START_DATE}/g, startDate)
    .replace(/{END_DATE}/g, endDate)
    .replace(/{SUMMARY}/g, summary);
  
  if (additionalInstructions) {
    prompt += `\n\n## Additional Instructions\n\n${additionalInstructions}`;
  }
  
  return prompt;
}

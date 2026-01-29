# Reminisce

A Slack archive viewer that generates AI-powered summaries of your team's history, organized by time periods (weeks, months, quarters).

## Prerequisites

- [Bun](https://bun.sh/) runtime
- SQLite3 (usually pre-installed on macOS/Linux)
- For summary generation: Claude CLI (`claude`) or Amp CLI (`amp`)

## Quick Start

### 1. Install dependencies

```bash
# Install summarizer dependencies
cd summarizer && bun install && cd ..

# Install webapp dependencies (server + client)
cd webapp && bun install && cd client && bun install && cd ../..
```

### 2. Get the database

**Option A: Bootstrap from production** (if you have k8s access, see [deploy/README.md](deploy/README.md))

**Option B: Import from Slack export**

```bash
# Place your Slack export zip in input_data/
# Extract it to slack_export/

cd summarizer
bun run summarize --init-db
bun run summarize --import

# Fetch custom emoji (requires SLACK_TOKEN env var)
# This enables custom emoji to display correctly in the webapp
export SLACK_TOKEN="xoxb-your-slack-bot-token"
bun run summarize --fetch-emoji
```

### 3. Run the webapp

```bash
cd webapp
bun run dev
```

Visit http://localhost:5173

## Generating Summaries

Summaries are generated in multiple steps, each requiring different AI providers.

### Prerequisites

- **Claude CLI** (`claude`) or **Amp CLI** (`amp`) - for summaries and titles
- **Gemini API key** - for image descriptions (set `GEMINI_API_KEY` or `GOOGLE_API_KEY` env var)

### Step 1: Generate Period Summaries

An AI agent (Claude or Amp) queries the SQLite database to write comprehensive summaries.

```bash
cd summarizer

# Generate a single month's summary
bun run summarize --type month --start 2021-03-01

# Preview without saving to database
bun run summarize --type month --start 2021-03-01 --preview

# Generate all months
bun run summarize --type month --all

# Use Amp instead of Claude
bun run summarize --type month --start 2021-03-01 --provider amp
```

**Cost estimate:** Free with Claude CLI (included with Claude subscription, but rate limited). Use `--provider amp` to avoid rate limits (~$0.50-2.00 per month, depends on message volume).

### Step 2: Generate Chapter Titles

Generate evocative chapter titles for periods that have summaries but no title.

```bash
# Generate titles for all periods missing them
bun run summarize --generate-titles

# Filter by type and date range
bun run summarize --generate-titles --type month --start 2021-01-01 --end 2021-12-31
```

**Cost estimate:** ~$0.01-0.02 per title

### Step 3: Describe Images

Uses Gemini to generate descriptions of all images in the Slack export. This enables semantic image search for the next step.

```bash
# Set your API keys
export GEMINI_API_KEY="your-api-key-here"
export SLACK_TOKEN="xoxb-your-slack-bot-token"  # Required to fetch images from Slack

# Describe all images (runs in parallel)
bun run describe-images

# Filter by date range
bun run describe-images --from 2021-01-01 --to 2021-12-31

# Limit number of images processed
bun run describe-images --limit 1000

# Retry only previously failed images
bun run describe-images --retry-failed

# Dry run to see what would be processed
bun run describe-images --dry-run
```

**Cost estimate:** ~$0.001 per image (Gemini Flash is very cheap). For 80k images, expect ~$80.

### Step 4: Select Featured Images

Uses Claude/Amp to select the 5 best images for each period based on the summary content.

```bash
# Select images for all periods
bun run select-images

# Filter by date range
bun run select-images --from 2021-01-01 --to 2021-12-31

# Limit to specific number of periods
bun run select-images --limit 10

# Use an existing Amp thread for context
bun run select-images --from 2022-07-01 --to 2022-07-01 --set-thread T-xxxxx
```

**Cost estimate:** ~$0.10-0.30 per period

### Step 5: Refresh Images (Optional)

If you need to update the image pool for periods without re-running image selection:

```bash
bun run summarize --refresh-images
bun run summarize --refresh-images --type month
```

**Cost estimate:** Free (no LLM calls, just database updates)

## Cost Summary

| Step | Per Unit | For 67 Months |
|------|----------|---------------|
| Summaries | $0.50-2.00/month | ~$70-130 |
| Titles | $0.01-0.02/title | ~$1-2 |
| Describe Images | $0.001/image | ~$80 (80k images) |
| Select Images | $0.10-0.30/period | ~$10-20 |
| **Total** | | **~$160-230** |

## Adapting for Another Company

This project was built for Gather but can be adapted for any Slack workspace. All company-specific configuration is in a single file:

**`config/company.ts`**

Edit this file to configure:
- Company name and description (for AI context)
- Slack workspace subdomain (for message links)
- Image context (typical image types for your company)
- Title context (for chapter title generation)
- Example caption (for image selection prompts)
- App branding title

## Deployment

See [deploy/README.md](deploy/README.md) for Kubernetes deployment instructions.

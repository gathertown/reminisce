# Reminisce - Agent Instructions

## Critical Warnings

### ⚠️ NEVER DELETE THE DATABASE

**DO NOT** run commands like:
- `rm data/reminisce.db`
- `DROP TABLE`
- `DELETE FROM` without explicit user confirmation

The database contains imported Slack data that takes significant time to re-import (2M+ messages). The original Slack export may not always be available.

If database changes are needed:
1. Ask the user first
2. Consider making a backup
3. Use targeted DELETE queries rather than dropping tables

## Project Structure

- `summarizer/` - CLI tool to import Slack data and generate summaries
- `webapp/` - Web interface to view summaries
- `data/reminisce.db` - SQLite database with all Slack data
- `slack_export/` - Extracted Slack export (can be deleted after import)
- `input_data/` - Source zip files
- `deploy/` - Kubernetes deployment configs

See [README.md](README.md) for setup and common commands.

## Database Schema

Key tables:
- `messages` - Slack messages with channel_id, user_id, ts, date, text
- `channels` - Public channels only (DMs/private channels are excluded)
- `users` - User profiles
- `files` - File attachments
- `reactions` - Emoji reactions per message
- `periods` - Generated summaries with optional title
- `period_images` - Images associated with periods

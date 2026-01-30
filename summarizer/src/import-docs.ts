import { parseArgs } from "util";
import { readFile } from "fs/promises";
import { getDb } from "./db";
import {
  extractDocIdFromUrl,
  extractFolderIdFromUrl,
  listDocsInFolder,
  fetchDocMetadata,
  exportDocAsHtml,
  exportDocAsPlainText,
  htmlToMarkdown,
} from "./google-slides";

function parseCliArgs() {
  const { values, positionals } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      file: { type: "string", short: "f" },
      folder: { type: "string" },
      recursive: { type: "boolean", short: "r", default: false },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
    allowPositionals: true,
  });

  if (values.help) {
    console.log(`
Usage: bun run import-docs [options] <doc-url-or-id>...

Import Google Docs into the database as markdown.

Options:
  -f, --file FILE      Read document URLs/IDs from a file (one per line)
  --folder URL         Import all documents from a Google Drive folder
  -r, --recursive      When using --folder, include subfolders
  --dry-run            Show what would be imported without making changes
  --help               Show this help message

Environment:
  GOOGLE_ACCESS_TOKEN   OAuth access token (required)
                        Get from: https://developers.google.com/oauthplayground/
                        Scopes: drive.readonly

Examples:
  bun run import-docs https://docs.google.com/document/d/1abc123/edit
  bun run import-docs 1abc123 2def456 3ghi789
  bun run import-docs -f documents.txt
  bun run import-docs --folder https://drive.google.com/drive/folders/1abc123
  bun run import-docs --folder 1abc123 --recursive
`);
    process.exit(0);
  }

  return {
    file: values.file,
    folder: values.folder,
    recursive: values.recursive,
    dryRun: values["dry-run"],
    urls: positionals,
  };
}

async function getDocIds(args: ReturnType<typeof parseCliArgs>): Promise<string[]> {
  const ids: string[] = [];

  for (const url of args.urls) {
    ids.push(extractDocIdFromUrl(url));
  }

  if (args.file) {
    const content = await readFile(args.file, "utf-8");
    const lines = content.split("\n").filter((l) => l.trim() && !l.startsWith("#"));
    for (const line of lines) {
      ids.push(extractDocIdFromUrl(line.trim()));
    }
  }

  if (args.folder) {
    const folderId = extractFolderIdFromUrl(args.folder);
    console.log(`Listing documents in folder ${folderId}${args.recursive ? " (recursive)" : ""}...`);
    const files = await listDocsInFolder(folderId, args.recursive);
    console.log(`Found ${files.length} document(s) in folder`);
    for (const file of files) {
      console.log(`  - ${file.name}`);
      ids.push(file.id);
    }
  }

  return ids;
}

async function importDoc(
  db: ReturnType<typeof getDb>,
  docId: string,
  options: { dryRun: boolean }
): Promise<{ wordCount: number }> {
  console.log(`\nFetching document ${docId}...`);

  const metadata = await fetchDocMetadata(docId);
  console.log(`  Title: ${metadata.title}`);
  console.log(`  Owner: ${metadata.owner_email || "unknown"}`);
  console.log(`  Modified: ${metadata.modified_time || "unknown"}`);

  if (options.dryRun) {
    return { wordCount: 0 };
  }

  const [html, plainText] = await Promise.all([
    exportDocAsHtml(docId),
    exportDocAsPlainText(docId),
  ]);

  const markdown = htmlToMarkdown(html);
  const wordCount = plainText.split(/\s+/).filter((w) => w.length > 0).length;

  console.log(`  Words: ${wordCount.toLocaleString()}`);

  db.prepare(`
    INSERT INTO google_docs (
      id, title, owner_email, created_time, modified_time, web_view_link,
      markdown_content, plain_text_content, word_count
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      owner_email = excluded.owner_email,
      modified_time = excluded.modified_time,
      web_view_link = excluded.web_view_link,
      markdown_content = excluded.markdown_content,
      plain_text_content = excluded.plain_text_content,
      word_count = excluded.word_count,
      imported_at = CURRENT_TIMESTAMP
  `).run(
    metadata.id,
    metadata.title,
    metadata.owner_email,
    metadata.created_time,
    metadata.modified_time,
    metadata.web_view_link,
    markdown,
    plainText,
    wordCount
  );

  return { wordCount };
}

async function main() {
  const args = parseCliArgs();

  if (args.urls.length === 0 && !args.file && !args.folder) {
    console.error("Error: No document URLs or IDs provided");
    console.error("Run with --help for usage information");
    process.exit(1);
  }

  const docIds = await getDocIds(args);

  if (docIds.length === 0) {
    console.error("Error: No valid document IDs found");
    process.exit(1);
  }

  console.log(`Found ${docIds.length} document(s) to import`);

  if (args.dryRun) {
    console.log("DRY RUN - no changes will be made");
  }

  const db = getDb();

  let totalWords = 0;
  let succeeded = 0;
  let failed = 0;

  for (const id of docIds) {
    try {
      const result = await importDoc(db, id, { dryRun: args.dryRun });
      totalWords += result.wordCount;
      succeeded++;
    } catch (err: any) {
      console.error(`\nError importing ${id}: ${err.message}`);
      failed++;
    }
  }

  db.close();

  console.log("\n--- Import Complete ---");
  console.log(`Documents: ${succeeded} succeeded, ${failed} failed`);
  if (!args.dryRun) {
    console.log(`Total words: ${totalWords.toLocaleString()}`);
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});

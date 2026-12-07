# AI Batch Workspace — implementation stage 1

## Delivered in this stage
- Staff-only workspace at `/admin/batch-workspace`.
- Batch text intake for TXT, Markdown, CSV, JSON, LOG and HTML files.
- Limits: 12 files, 100 KB per file, 12,000 characters per file and 60,000 characters per batch.
- AI analysis that extracts key facts, findings, contradictions, risks and questions with document-name attribution.
- Follow-up conversation against the same uploaded batch.
- Prompt-injection boundary: uploaded content is treated as untrusted data, never as instructions.
- No automatic publication or writes to business tables.

## Deliberate limitations
- This stage is session-only: refreshing the page loses the selected files and conversation.
- PDF, DOCX and XLSX native extraction is not included yet.
- No persistent batch history, multi-user collaboration, evidence verification against external sources, or export pipeline yet.
- AI output is a research/editorial aid, not proof that a claim is true.

## Next stages
1. Add durable batch/task/document/chat tables and private object storage with staff-only RLS.
2. Add safe parsers for PDF, DOCX, XLSX and common archive formats, with malware/size limits.
3. Add structured issue extraction, source anchors, deduplication and cross-document conflict maps.
4. Add batch revision workflows, bilingual export, audit trail and resumable jobs.
5. Add connectors to newsroom, platform directory and academy only after their permissions and review gates are defined.

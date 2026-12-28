export const GEMINI_API_TERMS_HREF = "https://ai.google.dev/gemini-api/terms";

export const PRIVACY_HEADING = "Privacy and data handling";

export const PRIVACY_UPLOAD_COPY =
  "Kit Forecast does not store uploaded files or extracted content. Uploaded PDFs, or text extracted in memory from Word .docx and plain-text lab manuals, are sent to Google Gemini for extraction. On Gemini's free tier, Google may use submitted content to improve its products and human reviewers may read it. Upload only synthetic or non-confidential documents.";

export const PRIVACY_USAGE_COPY =
  "Each extraction request also records a daily usage counter in Neon Postgres. That counter stores a daily-rotated salted SHA-256 hash of the client IP, not the IP itself. Rows older than 48 hours are deleted on the next extraction request, so old rows remain while the app is idle.";

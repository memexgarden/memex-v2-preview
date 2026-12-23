export function normalizeTranscriptLanguage(language?: string): string {
  const normalized = language?.trim().toLowerCase() ?? "";
  if (!normalized) {
    return "en";
  }
  if (normalized === "english") {
    return "en";
  }
  return normalized;
}

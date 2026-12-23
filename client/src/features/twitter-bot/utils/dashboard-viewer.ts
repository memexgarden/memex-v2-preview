export function normalizeTwitterBotDashboardTid(search: string): string | null {
  const rawTid = new URLSearchParams(search).get("tid");
  if (!rawTid) {
    return null;
  }

  const normalized = rawTid.trim().replace(/^@+/, "").toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

export function buildInvitePath(key: string): string {
  return `/invite?key=${encodeURIComponent(key)}`;
}

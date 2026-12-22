export function buildSharedNotesReferenceKey(params: {
  sharedResourceId: string;
  contentId: string;
}): string {
  return `shared:${params.sharedResourceId}:${params.contentId}`;
}

export function buildInvitePath(key: string): string {
  return `/invite?key=${encodeURIComponent(key)}`;
}

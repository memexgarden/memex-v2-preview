/**
 * Compares the signed-in account with the account at the time of this call.
 * The first user ID belongs to the session that already loads.
 */
export function trackAccount(globalUI: {
  readonly state: { user?: { id: string } | null };
}): () => boolean {
  const userId = globalUI.state.user?.id;
  return () => userId == null || globalUI.state.user?.id === userId;
}

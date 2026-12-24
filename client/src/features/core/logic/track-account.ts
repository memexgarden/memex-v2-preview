/**
 * Compares the signed-in account with the account at the time of this call.
 * The first user ID belongs to the session that already loads.
 */
export function trackAccount(
  getState: () => { user?: { id: string } | null },
): () => boolean {
  const userId = getState().user?.id;
  return () => userId == null || getState().user?.id === userId;
}

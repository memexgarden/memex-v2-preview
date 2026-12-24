/**
 * Tells later if the account of now is still signed in. A change that starts
 * before the account is known belongs to the account that loads.
 */
export function trackAccount(
  readState: () => { user?: { id: string } | null },
): () => boolean {
  const userId = readState().user?.id;
  return () => userId === undefined || readState().user?.id === userId;
}

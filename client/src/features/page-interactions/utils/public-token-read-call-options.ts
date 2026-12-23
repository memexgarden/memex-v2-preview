export function getPublicTokenReadCallOptions(
  publicToken?: string,
): { skipJwtCheck: true } | undefined {
  // Public-token reads can proceed without a session. The cloud
  // function service still sends an access token when one is available.
  return publicToken?.trim() ? { skipJwtCheck: true } : undefined;
}

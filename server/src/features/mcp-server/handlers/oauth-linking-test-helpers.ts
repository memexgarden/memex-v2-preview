export function extractResourceMetadataUrl(
  wwwAuthenticate: string | null,
): string {
  const match = wwwAuthenticate?.match(/resource_metadata="([^"]+)"/);
  if (!match?.[1]) {
    throw new Error(
      `Missing resource_metadata in WWW-Authenticate: ${String(wwwAuthenticate)}`,
    );
  }
  return match[1];
}

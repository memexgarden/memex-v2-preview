export function resolveAudioPlaylistUrl(options: {
  masterUrl: string;
  masterContents: string;
  targetAudioBitrateBitsPerSecond: number;
}): string;
export function extractAudioAssetUrls(
  audioPlaylistUrl: string,
  playlistContents: string,
): string[];
export function rewriteAudioPlaylistContents(options: {
  originalContents: string;
  audioPlaylistUrl: string;
  localPathByAssetUrl: ReadonlyMap<string, string>;
}): string;

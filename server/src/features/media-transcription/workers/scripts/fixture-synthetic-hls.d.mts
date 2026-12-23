export function buildSyntheticSilenceWindowsFromChunks(
  chunks: ReadonlyArray<{ endMs: number }>,
  totalDurationMs: number,
): number[][];
export function buildSyntheticAudioPlaylist(options: {
  segmentDurationMs: number;
  silenceWindowsMs: number[][];
  totalDurationMs: number;
}): string;
export function buildSyntheticMasterPlaylist(): string;

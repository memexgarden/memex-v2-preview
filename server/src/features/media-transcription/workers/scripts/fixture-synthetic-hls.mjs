const DEFAULT_BOUNDARY_SILENCE_RADIUS_MS = 10_000;

export function buildSyntheticSilenceWindowsFromChunks(
  chunks,
  totalDurationMs,
) {
  const rawWindows = chunks
    .slice(0, -1)
    .map((chunk) => Number(chunk.endMs))
    .filter((boundaryMs) => Number.isFinite(boundaryMs))
    .map((boundaryMs) => [
      boundaryMs - DEFAULT_BOUNDARY_SILENCE_RADIUS_MS,
      boundaryMs + DEFAULT_BOUNDARY_SILENCE_RADIUS_MS,
    ])
    .map(([rawStartMs, rawEndMs]) => [
      Math.max(0, Math.min(rawStartMs, totalDurationMs)),
      Math.max(0, Math.min(rawEndMs, totalDurationMs)),
    ])
    .filter(([startMs, endMs]) => endMs > startMs)
    .sort((left, right) => left[0] - right[0]);

  const mergedWindows = [];
  for (const windowValue of rawWindows) {
    const previous = mergedWindows.at(-1);
    if (!previous || windowValue[0] > previous[1]) {
      mergedWindows.push(windowValue);
      continue;
    }

    previous[1] = Math.max(previous[1], windowValue[1]);
  }

  return mergedWindows.map(([startMs, endMs]) => [
    Math.round(startMs),
    Math.round(endMs),
  ]);
}

function shouldUseSilencePrimitiveForSegment({
  segmentStartMs,
  segmentEndMs,
  silenceWindowsMs,
}) {
  return silenceWindowsMs.some(
    (windowValue) =>
      segmentStartMs < windowValue[1] && segmentEndMs > windowValue[0],
  );
}

export function buildSyntheticAudioPlaylist({
  segmentDurationMs,
  silenceWindowsMs,
  totalDurationMs,
}) {
  const segmentCount = Math.max(
    1,
    Math.ceil(totalDurationMs / segmentDurationMs),
  );
  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    "#EXT-X-PLAYLIST-TYPE:VOD",
    "#EXT-X-INDEPENDENT-SEGMENTS",
    `#EXT-X-TARGETDURATION:${Math.max(1, Math.ceil(segmentDurationMs / 1000))}`,
    '#EXT-X-MAP:URI="../primitives/init.mp4"',
  ];

  for (let segmentIndex = 0; segmentIndex < segmentCount; segmentIndex += 1) {
    const segmentStartMs = segmentIndex * segmentDurationMs;
    const segmentEndMs = Math.min(
      totalDurationMs,
      segmentStartMs + segmentDurationMs,
    );
    const resolvedSegmentDurationMs = Math.max(
      1,
      segmentEndMs - segmentStartMs,
    );
    const segmentFileName = shouldUseSilencePrimitiveForSegment({
      segmentStartMs,
      segmentEndMs,
      silenceWindowsMs,
    })
      ? "../primitives/silence.m4s"
      : "../primitives/sound.m4s";
    lines.push(`#EXTINF:${(resolvedSegmentDurationMs / 1000).toFixed(3)},`);
    lines.push(segmentFileName);
  }

  lines.push("#EXT-X-ENDLIST");
  return lines.join("\n");
}

export function buildSyntheticMasterPlaylist() {
  return [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    "#EXT-X-INDEPENDENT-SEGMENTS",
    '#EXT-X-MEDIA:NAME="Audio",TYPE=AUDIO,GROUP-ID="audio-fixture",AUTOSELECT=YES,URI="audio.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=64000,CODECS="mp4a.40.2",AUDIO="audio-fixture"',
    "audio.m3u8",
  ].join("\n");
}

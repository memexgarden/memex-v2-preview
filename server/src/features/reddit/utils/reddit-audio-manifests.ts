export function getRedditMediaBaseUrl(
  mediaUrl: string | undefined,
): string | undefined {
  if (!mediaUrl?.trim()) {
    return undefined;
  }

  try {
    const parsed = new URL(mediaUrl);
    if (parsed.hostname !== "v.redd.it") {
      return undefined;
    }

    const [mediaId] = parsed.pathname
      .split("/")
      .map((part) => part.trim())
      .filter(Boolean);

    return mediaId ? `${parsed.origin}/${mediaId}` : undefined;
  } catch {
    return undefined;
  }
}

export function parseRedditAudioFileFromDashManifest(params: {
  manifest: string;
  manifestUrl: string;
}): string | undefined {
  const matches = Array.from(
    params.manifest.matchAll(
      /<BaseURL>\s*([^<]*CMAF_AUDIO_[^<]+)\s*<\/BaseURL>/g,
    ),
  );
  const selectedMatch = matches
    .map((match) => match[1]?.trim())
    .filter((value): value is string => !!value)
    .sort((left, right) => {
      const leftBitrate =
        Number.parseInt(left.match(/CMAF_AUDIO_(\d+)/)?.[1] ?? "0", 10) || 0;
      const rightBitrate =
        Number.parseInt(right.match(/CMAF_AUDIO_(\d+)/)?.[1] ?? "0", 10) || 0;

      return rightBitrate - leftBitrate;
    })[0];

  return selectedMatch
    ? new URL(selectedMatch, params.manifestUrl).toString()
    : undefined;
}

export function parseRedditAudioFileFromHlsManifest(params: {
  manifest: string;
  manifestUrl: string;
}): string | undefined {
  const audioMatches = Array.from(
    params.manifest.matchAll(/#EXT-X-MEDIA:.*URI="([^"]+)".*TYPE=AUDIO/g),
  );
  const selectedMatch = audioMatches
    .map((match) => match[1]?.trim())
    .filter((value): value is string => !!value)
    .sort((left, right) => {
      const leftBitrate =
        Number.parseInt(left.match(/AUDIO_(\d+)/)?.[1] ?? "0", 10) || 0;
      const rightBitrate =
        Number.parseInt(right.match(/AUDIO_(\d+)/)?.[1] ?? "0", 10) || 0;

      return rightBitrate - leftBitrate;
    })[0];

  return selectedMatch
    ? new URL(selectedMatch, params.manifestUrl).toString()
    : undefined;
}

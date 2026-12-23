function parseM3u8AttributeList(rawValue) {
  if (typeof rawValue !== "string" || rawValue.trim().length === 0) {
    return {};
  }

  const attributes = {};
  const matcher = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/gi;
  let match;
  while ((match = matcher.exec(rawValue)) !== null) {
    const [, key, rawAttrValue] = match;
    const normalizedValue = rawAttrValue.startsWith('"')
      ? rawAttrValue.slice(1, -1)
      : rawAttrValue;
    attributes[key] = normalizedValue;
  }

  return attributes;
}

function parseAudioBitrate(value) {
  if (typeof value !== "string" || value.length === 0) {
    return 0;
  }

  const direct = value.match(/(?:^|[_/-])(32000|64000|128000)(?:[_/.?-]|$)/);
  if (direct?.[1]) {
    return Number.parseInt(direct[1], 10);
  }

  const viaGroup = value.match(/audio-(\d{4,6})/);
  if (viaGroup?.[1]) {
    return Number.parseInt(viaGroup[1], 10);
  }

  return 0;
}

function selectPreferredAudioRendition(
  candidates,
  targetAudioBitrateBitsPerSecond,
) {
  return candidates.reduce((best, candidate) => {
    if (!best) {
      return candidate;
    }

    const bestDistance = Math.abs(
      (best.bitrate || 0) - targetAudioBitrateBitsPerSecond,
    );
    const candidateDistance = Math.abs(
      (candidate.bitrate || 0) - targetAudioBitrateBitsPerSecond,
    );
    if (candidateDistance !== bestDistance) {
      return candidateDistance < bestDistance ? candidate : best;
    }

    return (candidate.bitrate || 0) < (best.bitrate || 0) ? candidate : best;
  }, null);
}

export function resolveAudioPlaylistUrl({
  masterUrl,
  masterContents,
  targetAudioBitrateBitsPerSecond,
}) {
  const lines = masterContents
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.some((line) => line.startsWith("#EXTINF:"))) {
    return masterUrl;
  }

  const mediaCandidates = [];
  for (const line of lines) {
    if (!line.startsWith("#EXT-X-MEDIA:")) {
      continue;
    }
    const attributes = parseM3u8AttributeList(
      line.slice("#EXT-X-MEDIA:".length),
    );
    if (
      String(attributes.TYPE ?? "").toUpperCase() !== "AUDIO" ||
      typeof attributes.URI !== "string" ||
      attributes.URI.trim().length === 0
    ) {
      continue;
    }
    const absoluteUrl = new URL(attributes.URI, masterUrl).toString();
    mediaCandidates.push({
      bitrate: parseAudioBitrate(
        `${absoluteUrl}|${String(attributes["GROUP-ID"] ?? "")}`,
      ),
      url: absoluteUrl,
    });
  }

  if (mediaCandidates.length > 0) {
    return (
      selectPreferredAudioRendition(
        mediaCandidates,
        targetAudioBitrateBitsPerSecond,
      )?.url ?? mediaCandidates[0].url
    );
  }

  const inlineVariant = lines.find((line) => !line.startsWith("#"));
  if (inlineVariant && /\.m3u8(?:$|\?)/i.test(inlineVariant)) {
    return new URL(inlineVariant, masterUrl).toString();
  }

  return masterUrl;
}

export function extractAudioAssetUrls(audioPlaylistUrl, playlistContents) {
  const lines = playlistContents
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const urls = [];
  let expectingSegmentUrl = false;

  for (const line of lines) {
    if (line.startsWith("#EXT-X-MAP:")) {
      const attributes = parseM3u8AttributeList(
        line.slice("#EXT-X-MAP:".length),
      );
      if (typeof attributes.URI === "string" && attributes.URI.length > 0) {
        urls.push(new URL(attributes.URI, audioPlaylistUrl).toString());
      }
      continue;
    }

    if (line.startsWith("#EXTINF:")) {
      expectingSegmentUrl = true;
      continue;
    }

    if (line.startsWith("#")) {
      continue;
    }

    if (expectingSegmentUrl || line.length > 0) {
      urls.push(new URL(line, audioPlaylistUrl).toString());
      expectingSegmentUrl = false;
    }
  }

  return [...new Set(urls)];
}

export function rewriteAudioPlaylistContents({
  originalContents,
  audioPlaylistUrl,
  localPathByAssetUrl,
}) {
  const inputLines = originalContents.split("\n");
  const outputLines = [];
  let expectingSegmentUrl = false;

  for (const rawLine of inputLines) {
    const line = rawLine.trim();
    if (line.length === 0) {
      outputLines.push(rawLine);
      continue;
    }

    if (line.startsWith("#EXT-X-MAP:")) {
      const attributes = parseM3u8AttributeList(
        line.slice("#EXT-X-MAP:".length),
      );
      if (typeof attributes.URI === "string") {
        const absoluteUrl = new URL(
          attributes.URI,
          audioPlaylistUrl,
        ).toString();
        const localPath = localPathByAssetUrl.get(absoluteUrl);
        if (localPath) {
          outputLines.push(
            rawLine.replace(
              /URI="[^"]*"/,
              `URI="${localPath.replace(/\\/g, "/")}"`,
            ),
          );
          continue;
        }
      }

      outputLines.push(rawLine);
      continue;
    }

    if (line.startsWith("#EXTINF:")) {
      expectingSegmentUrl = true;
      outputLines.push(rawLine);
      continue;
    }

    if (line.startsWith("#")) {
      outputLines.push(rawLine);
      continue;
    }

    if (expectingSegmentUrl) {
      const absoluteUrl = new URL(line, audioPlaylistUrl).toString();
      outputLines.push(localPathByAssetUrl.get(absoluteUrl) ?? rawLine);
      expectingSegmentUrl = false;
      continue;
    }

    outputLines.push(rawLine);
  }

  return outputLines.join("\n");
}

export function parseM3u8AttributeList(rawValue) {
    if (typeof rawValue !== 'string' || rawValue.trim().length === 0) {
        return {}
    }

    const attributes = {}
    const matcher = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/gi
    let match = matcher.exec(rawValue)
    while (match) {
        const key = match[1]
        const value = match[2]
        attributes[key] =
            value.startsWith('"') && value.endsWith('"')
                ? value.slice(1, -1)
                : value
        match = matcher.exec(rawValue)
    }

    return attributes
}

function parseHlsByteRange(value, implicitOffset) {
    const match = /^(\d+)(?:@(\d+))?$/.exec(value)
    const length = Number(match?.[1])
    const offset = match?.[2] == null ? implicitOffset : Number(match[2])
    if (
        !Number.isSafeInteger(length) ||
        length <= 0 ||
        !Number.isSafeInteger(offset) ||
        !Number.isSafeInteger(offset + length)
    ) {
        throw new Error('Invalid HLS byte range')
    }
    return { length, offset }
}

export function parseRemoteHlsMediaPlaylist(params) {
    const lines = params.mediaPlaylistContents
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)

    let initSegment = null
    const segmentEntries = []
    let currentStartMs = 0
    let durationMs = null
    let byteRangeTag = null

    for (const line of lines) {
        if (line.startsWith('#EXT-X-MAP:')) {
            const attributes = parseM3u8AttributeList(
                line.slice('#EXT-X-MAP:'.length),
            )
            if (typeof attributes.URI === 'string') {
                initSegment = {
                    url: new URL(
                        attributes.URI,
                        params.mediaPlaylistUrl,
                    ).toString(),
                    byteRange:
                        attributes.BYTERANGE == null
                            ? null
                            : parseHlsByteRange(attributes.BYTERANGE, 0),
                }
            }
            continue
        }

        if (line.startsWith('#EXT-X-BYTERANGE:')) {
            byteRangeTag = line.slice('#EXT-X-BYTERANGE:'.length)
            continue
        }

        if (line.startsWith('#EXTINF:')) {
            const durationSeconds = Number.parseFloat(
                line.slice('#EXTINF:'.length).split(',', 1)[0],
            )
            durationMs =
                Number.isFinite(durationSeconds) && durationSeconds > 0
                    ? Math.round(durationSeconds * 1000)
                    : null
            continue
        }

        if (line.startsWith('#')) {
            continue
        }

        const rangeTag = byteRangeTag
        byteRangeTag = null
        if (durationMs == null) {
            continue
        }

        const url = new URL(line, params.mediaPlaylistUrl).toString()
        const previousSegment = segmentEntries.at(-1)
        const previousRange =
            previousSegment?.url === url ? previousSegment.byteRange : null
        const byteRange =
            rangeTag == null
                ? null
                : parseHlsByteRange(
                      rangeTag,
                      previousRange
                          ? previousRange.offset + previousRange.length
                          : null,
                  )
        segmentEntries.push({
            url,
            startMs: currentStartMs,
            endMs: currentStartMs + durationMs,
            durationMs,
            ...(initSegment && { initSegment }),
            ...(byteRange && { byteRange }),
        })
        currentStartMs += durationMs
        durationMs = null
    }

    return {
        initSegmentUrl:
            segmentEntries.find((entry) => entry.initSegment)?.initSegment
                .url ?? null,
        segmentEntries,
        mediaDurationMs: currentStartMs,
    }
}

export function findSegmentWindowForRange(segmentEntries, startMs, endMs) {
    if (!Array.isArray(segmentEntries) || segmentEntries.length === 0) {
        throw new Error(
            'Cannot derive HLS segment window without segment entries',
        )
    }

    const safeEndMs = Math.max(startMs + 1, endMs)
    const startIndexCandidate = segmentEntries.findIndex(
        (entry) => entry.endMs > startMs,
    )
    const resolvedStartIndex =
        startIndexCandidate === -1
            ? segmentEntries.length - 1
            : startIndexCandidate
    const endIndexCandidate = segmentEntries.findIndex(
        (entry, index) =>
            index >= resolvedStartIndex && entry.endMs >= safeEndMs,
    )
    const resolvedEndIndex =
        endIndexCandidate === -1 ? segmentEntries.length - 1 : endIndexCandidate
    const selectedSegments = segmentEntries.slice(
        resolvedStartIndex,
        resolvedEndIndex + 1,
    )

    if (selectedSegments.length === 0) {
        throw new Error('Resolved empty HLS segment window')
    }

    return {
        endIndex: resolvedEndIndex,
        playlistEndMs: selectedSegments[selectedSegments.length - 1].endMs,
        playlistStartMs: selectedSegments[0].startMs,
        segments: selectedSegments,
        startIndex: resolvedStartIndex,
    }
}

export function buildSubsetHlsPlaylistContents({ mediaSequence, segments }) {
    const targetDurationSeconds = Math.max(
        1,
        Math.ceil(
            Math.max(
                ...segments.map((segment) =>
                    Number.isFinite(segment.durationMs)
                        ? segment.durationMs / 1000
                        : 0,
                ),
            ),
        ),
    )

    const lines = [
        '#EXTM3U',
        '#EXT-X-VERSION:6',
        `#EXT-X-TARGETDURATION:${targetDurationSeconds}`,
        '#EXT-X-PLAYLIST-TYPE:VOD',
        `#EXT-X-MEDIA-SEQUENCE:${mediaSequence}`,
    ]

    let lastInitSegment = null
    for (const segment of segments) {
        if (segment.initSegment && segment.initSegment !== lastInitSegment) {
            const { url, byteRange } = segment.initSegment
            const range = byteRange
                ? `,BYTERANGE="${byteRange.length}@${byteRange.offset}"`
                : ''
            lines.push(`#EXT-X-MAP:URI="${url}"${range}`)
            lastInitSegment = segment.initSegment
        }
        lines.push(`#EXTINF:${(segment.durationMs / 1000).toFixed(3)},`)
        if (segment.byteRange) {
            const { length, offset } = segment.byteRange
            lines.push(`#EXT-X-BYTERANGE:${length}@${offset}`)
        }
        lines.push(segment.url)
    }

    lines.push('#EXT-X-ENDLIST')
    return lines.join('\n')
}

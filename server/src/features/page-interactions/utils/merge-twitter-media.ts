import { type TweetContentEntity } from './save-content-entity-shared'

export function mergeTwitterMedia(params: {
    baseMedia: TweetContentEntity['media']
    incomingMedia: TweetContentEntity['media']
}): TweetContentEntity['media'] {
    if (!params.incomingMedia.length) {
        return params.baseMedia
    }

    const mergedMedia: TweetContentEntity['media'] = []
    const seenKeys = new Set<string>()
    const allMedia = [...params.baseMedia, ...params.incomingMedia]

    for (const entry of allMedia) {
        const key =
            entry.type === 'image'
                ? (entry.asset_id ?? entry.original_url)
                : entry.type === 'youtube'
                  ? (entry.asset_id ?? entry.original_url)
                  : (entry.thumbnail?.asset_id ??
                    entry.thumbnail?.original_url ??
                    entry.original_url)

        if (key && seenKeys.has(key)) {
            const existingIndex = mergedMedia.findIndex((item) => {
                const itemKey =
                    item.type === 'image'
                        ? (item.asset_id ?? item.original_url)
                        : item.type === 'youtube'
                          ? (item.asset_id ?? item.original_url)
                          : (item.thumbnail?.asset_id ??
                            item.thumbnail?.original_url ??
                            item.original_url)
                return itemKey === key
            })

            if (existingIndex >= 0) {
                const existing = mergedMedia[existingIndex]
                if (existing.type === 'image' && entry.type === 'image') {
                    mergedMedia[existingIndex] = {
                        ...existing,
                        ...entry,
                        asset_id: existing.asset_id ?? entry.asset_id,
                        original_url:
                            existing.original_url ?? entry.original_url,
                        description:
                            entry.description?.trim() || existing.description,
                    }
                } else if (
                    existing.type === 'youtube' &&
                    entry.type === 'youtube'
                ) {
                    mergedMedia[existingIndex] = {
                        ...existing,
                        ...entry,
                        asset_id: entry.asset_id ?? existing.asset_id,
                        original_url:
                            entry.original_url ?? existing.original_url,
                    }
                } else if (entry.type === 'youtube') {
                    mergedMedia[existingIndex] = {
                        type: 'youtube',
                        asset_id:
                            entry.asset_id ??
                            (existing.type === 'youtube'
                                ? existing.asset_id
                                : undefined),
                        original_url:
                            entry.original_url ?? existing.original_url,
                    }
                } else if (
                    existing.type === 'video' &&
                    entry.type === 'video'
                ) {
                    mergedMedia[existingIndex] = {
                        ...existing,
                        ...entry,
                        original_url:
                            entry.original_url ?? existing.original_url,
                        thumbnail:
                            entry.thumbnail != null ||
                            existing.thumbnail != null
                                ? {
                                      ...(existing.thumbnail ?? {
                                          type: 'image' as const,
                                      }),
                                      ...(entry.thumbnail ?? {}),
                                      asset_id:
                                          existing.thumbnail?.asset_id ??
                                          entry.thumbnail?.asset_id,
                                      original_url:
                                          existing.thumbnail?.original_url ??
                                          entry.thumbnail?.original_url,
                                      description:
                                          entry.thumbnail?.description?.trim() ||
                                          existing.thumbnail?.description,
                                  }
                                : undefined,
                        transcript: entry.transcript ?? existing.transcript,
                    }
                }
            }
            continue
        }

        if (key) {
            seenKeys.add(key)
        }
        mergedMedia.push(entry)
    }

    return mergedMedia
}

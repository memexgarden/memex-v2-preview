export function preserveGeneratedMedia(
    existingValue: unknown,
    patchValue: unknown,
): unknown {
    if (!Array.isArray(existingValue) || !Array.isArray(patchValue)) {
        return patchValue
    }

    const existingGeneratedMedia = existingValue.filter(
        (entry): entry is Record<string, unknown> =>
            !!entry &&
            typeof entry === 'object' &&
            !Array.isArray(entry) &&
            (entry as { type?: unknown }).type === 'video',
    )
    return patchValue.map((entry) => {
        if (
            !entry ||
            typeof entry !== 'object' ||
            Array.isArray(entry) ||
            (entry as { type?: unknown }).type !== 'video'
        ) {
            return entry
        }

        const patchMedia = entry as Record<string, unknown>
        const assetId = patchMedia.asset_id
        const originalUrl = patchMedia.original_url
        const existingMedia =
            (typeof assetId === 'string' && assetId
                ? existingGeneratedMedia.find(
                      (media) => media.asset_id === assetId,
                  )
                : undefined) ??
            (typeof originalUrl === 'string' && originalUrl
                ? existingGeneratedMedia.find(
                      (media) =>
                          media.original_url === originalUrl &&
                          (!assetId || !media.asset_id),
                  )
                : undefined)
        const preservedKeys = [
            'summary_data',
            'chapter_data',
            'transcript',
            'transcript_ref',
            'summary',
        ]
        const preserved = Object.fromEntries(
            preservedKeys.flatMap((key) =>
                !patchMedia[key] && existingMedia?.[key] != null
                    ? [[key, existingMedia[key]]]
                    : [],
            ),
        )
        return Object.keys(preserved).length > 0
            ? { ...patchMedia, ...preserved }
            : entry
    })
}

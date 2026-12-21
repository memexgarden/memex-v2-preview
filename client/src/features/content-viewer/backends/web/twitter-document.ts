import type { TweetContentEntity } from '@app/common/features/page-interactions/types'

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function escapeHtml(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#039;')
}

function getSafeHttpUrl(value: string | undefined): string | null {
    if (!value) {
        return null
    }

    try {
        const url = new URL(value)
        return url.protocol === 'https:' || url.protocol === 'http:'
            ? url.toString()
            : null
    } catch {
        return null
    }
}

function getAuthorInitials(name: string): string {
    const initials = name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? '')
        .join('')

    return initials || 'X'
}

function formatTweetTimestamp(timestamp: number | undefined): string | null {
    if (timestamp == null || !Number.isFinite(timestamp)) {
        return null
    }

    const date = new Date(timestamp)
    if (Number.isNaN(date.getTime())) {
        return null
    }

    const months = [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'May',
        'Jun',
        'Jul',
        'Aug',
        'Sep',
        'Oct',
        'Nov',
        'Dec',
    ]
    const hours = date.getUTCHours()
    const minutes = String(date.getUTCMinutes()).padStart(2, '0')
    const meridiem = hours >= 12 ? 'PM' : 'AM'
    const displayHours = hours % 12 || 12

    return `${months[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()} · ${displayHours}:${minutes} ${meridiem} UTC`
}

function buildTweetMediaHtml(entity: TweetContentEntity): string {
    const mediaItems = entity.media.flatMap((entry) => {
        if (entry.type === 'image') {
            const url = getSafeHttpUrl(entry.original_url)
            return url
                ? [
                      `<figure class="relative grid place-items-center min-h-56 overflow-hidden bg-muted [&_img]:size-full [&_img]:max-h-130 [&_img]:object-cover"><img src="${escapeHtml(url)}" alt="${escapeHtml(entry.description || 'Post image')}" loading="lazy"></figure>`,
                  ]
                : []
        }

        if (entry.type === 'video') {
            const thumbnailUrl = getSafeHttpUrl(entry.thumbnail?.original_url)
            const videoUrl = getSafeHttpUrl(entry.original_url)
            if (!thumbnailUrl && !videoUrl) {
                return []
            }

            const preview = thumbnailUrl
                ? `<img src="${escapeHtml(thumbnailUrl)}" alt="Video preview" loading="lazy">`
                : '<span class="text-muted-foreground text-lg">Video</span>'
            return videoUrl
                ? [
                      `<a class="relative grid place-items-center min-h-56 overflow-hidden bg-muted [&_img]:size-full [&_img]:max-h-130 [&_img]:object-cover no-underline" href="${escapeHtml(videoUrl)}" target="_blank" rel="noreferrer">${preview}<span class="absolute grid place-items-center size-14 rounded-full bg-primary text-primary-foreground text-xl" aria-hidden="true">▶</span><span class="sr-only">Open post video</span></a>`,
                  ]
                : [
                      `<figure class="relative grid place-items-center min-h-56 overflow-hidden bg-muted [&_img]:size-full [&_img]:max-h-130 [&_img]:object-cover no-underline">${preview}</figure>`,
                  ]
        }

        const youtubeUrl = getSafeHttpUrl(entry.original_url)
        return youtubeUrl
            ? [
                  `<a class="block mt-6 p-4 border rounded-xl no-underline [&_p]:mt-2 [&_p]:break-words text-primary font-semibold" href="${escapeHtml(youtubeUrl)}" target="_blank" rel="noreferrer">Watch the linked video on YouTube <span aria-hidden="true">↗</span></a>`,
              ]
            : []
    })

    return mediaItems.length > 0
        ? `<div class="grid gap-0.5 mt-6 overflow-hidden rounded-xl border ${mediaItems.length > 1 ? 'grid-cols-2' : ''}">${mediaItems.join('')}</div>`
        : ''
}

function buildQuotedTextHtml(entity: TweetContentEntity): string {
    const quotedText = entity.quote_tweet?.trim()
    if (!quotedText || UUID_PATTERN.test(quotedText)) {
        return ''
    }

    return `<blockquote class="block mt-6 p-4 border rounded-xl no-underline [&_p]:mt-2 [&_p]:break-words"><span class="text-muted-foreground text-sm font-semibold">Quoted post</span><p>${escapeHtml(quotedText).replaceAll('\n', '<br>')}</p></blockquote>`
}

export function buildTwitterViewerHtml(params: {
    entity: TweetContentEntity
    sourceUrl: string
}): string {
    const { entity } = params
    const sourceUrl = getSafeHttpUrl(params.sourceUrl)
    const avatarUrl = getSafeHttpUrl(entity.author_profile_image_url)
    const authorName = entity.author_name.trim() || 'Unknown author'
    const handle = entity.author_handle.trim().replace(/^@/, '')
    const timestamp = formatTweetTimestamp(entity.published_at)
    const isoTimestamp = timestamp
        ? new Date(entity.published_at ?? 0).toISOString()
        : null
    const verificationLabel = entity.author_verified_type
        ? `Verified (${entity.author_verified_type})`
        : 'Verified account'
    const verifiedBadge = entity.author_verified
        ? `<span class="inline-grid place-items-center size-4.5 rounded-full bg-primary text-primary-foreground text-xs" title="${escapeHtml(verificationLabel)}" aria-label="${escapeHtml(verificationLabel)}">✓</span>`
        : ''
    const avatar = avatarUrl
        ? `<span class="relative grid place-items-center shrink-0 size-12 overflow-hidden rounded-full bg-muted text-muted-foreground [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover"><span class="grid place-items-center font-bold">${escapeHtml(getAuthorInitials(authorName))}</span><img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(`${authorName} avatar`)}"></span>`
        : `<span class="relative grid place-items-center shrink-0 size-12 overflow-hidden rounded-full bg-muted text-muted-foreground [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover grid place-items-center font-bold" aria-hidden="true">${escapeHtml(getAuthorInitials(authorName))}</span>`
    const sourceLink = sourceUrl
        ? `<a class="text-primary font-semibold no-underline hover:underline" href="${escapeHtml(sourceUrl)}" target="_blank" rel="noreferrer">View on X <span aria-hidden="true">↗</span></a>`
        : ''

    return `<!doctype html>
<html lang="en" class="bg-background text-foreground font-sans">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(authorName)} on X</title>

</head>
<body>
<main class="w-full px-6 pt-10 pb-20">
<article class="w-full max-w-2xl mx-auto pb-8" aria-label="Post by ${escapeHtml(authorName)}">
<header class="flex items-center gap-3 mb-6">${avatar}<div class="min-w-0"><div class="flex items-center gap-1 min-w-0"><span class="truncate text-lg font-bold">${escapeHtml(authorName)}</span>${verifiedBadge}</div><div class="text-sm text-muted-foreground">@${escapeHtml(handle || 'unknown')}</div></div></header>
${entity.title ? `<h1 class="mb-3 text-xl font-bold">${escapeHtml(entity.title)}</h1>` : ''}
<p class="text-lg whitespace-pre-wrap break-words">${escapeHtml(entity.text).replaceAll('\n', '<br>')}</p>
${buildTweetMediaHtml(entity)}
${buildQuotedTextHtml(entity)}
${timestamp || sourceLink ? `<footer class="flex flex-wrap items-center gap-2 mt-7 pb-4 border-b text-muted-foreground text-sm">${timestamp && isoTimestamp ? `<time datetime="${isoTimestamp}">${escapeHtml(timestamp)}</time>` : ''}${timestamp && sourceLink ? '<span aria-hidden="true">·</span>' : ''}${sourceLink}</footer>` : ''}
</article>
</main>
</body>
</html>`
}

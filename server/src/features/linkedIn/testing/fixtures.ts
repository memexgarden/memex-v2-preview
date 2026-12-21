import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { MediaTranscriptionResponse } from '../../media-transcription/services'

const TEST_DIR = __dirname

function readRequiredTextFixture(path: string, message: string): string {
    if (!existsSync(path)) {
        throw new Error(message)
    }

    return readFileSync(path, 'utf8')
}

export const LINKEDIN_DIMA_DURAH_POST_URL =
    'https://www.linkedin.com/posts/dima-durah_people-love-signing-up-for-new-ai-products-share-7473715024612507648-4ylt'
export const LINKEDIN_DIMA_DURAH_POST_ID =
    'https://www.linkedin.com/posts/dima-durah_people-love-signing-up-for-new-ai-products-activity-7473715027884064768-7F_R'
export const LINKEDIN_DIMA_DURAH_PROFILE_EXTERNAL_ID =
    'https://de.linkedin.com/in/dima-durah'
export const LINKEDIN_DIMA_DURAH_PROFILE_REQUEST_URL =
    'https://www.linkedin.com/in/dima-durah'
export const LINKEDIN_DIMA_DURAH_PROFILE_DESCRIPTION =
    '2x founder, ex-journalist, longtime frontier-tech operator. I turn complex ideas into…'
export const LINKEDIN_DIMA_DURAH_PROFILE_PAGE_AVATAR_URL =
    'https://media.licdn.com/dms/image/v2/D4D03AQE2kZhn-QEucQ/profile-displayphoto-scale_200_200/B4DaBUUsuXIQAc-/0/1788121108754?e=2147483647&v=beta&t=A3Ur8qDWKKsqGHSrCWEQB9QFaXPNRx43835mH0x9QyI'
export const LINKEDIN_DIMA_DURAH_PROFILE_AVATAR_URL =
    'https://media.licdn.com/dms/image/v2/D4D03AQGJQEoGJ4t8mg/profile-displayphoto-scale_200_200/B4DZw8v1LKI4AY-/0/1770545698376?e=2147483647&v=beta&t=6GD_aCEfYKVHZ_ugFa3QxOhBxvmANnBQqzRi0QYI2xA'
export const LINKEDIN_DIMA_DURAH_POST_IMAGE_URL =
    'https://media.licdn.com/dms/image/v2/D4D22AQEfOwC1HpBUig/feedshare-shrink_800/B4DZ7f4DkVI4Ag-/0/1781872487465?e=2147483647&v=beta&t=QL4tCey1cur4zflTlP7QYwlGLorAxXY66uw70mccvJs'
export const LINKEDIN_DIMA_DURAH_PUBLISHED_AT = '2026-06-19T12:35:17.540Z'
export const LINKEDIN_DIMA_DURAH_HEADLINE =
    'People love signing up for new AI products.'
export const LINKEDIN_DIMA_DURAH_OG_DESCRIPTION =
    "People love signing up for new AI products. Using them? That's a different story. At Tendem by Toloka, we watched this pattern play out every day."

export const LINKEDIN_DIMA_DURAH_ARTICLE_BODY = [
    "People love signing up for new AI products. Using them? That's a different story.",
    'At Tendem by Toloka, we watched this pattern play out every day. Someone creates an account, opens the product, hits the chat UI, and freezes.',
    "Best practices say: add random suggested prompts. Give them options. But then users get overwhelmed, don't know what to submit because they don't want to waste their promo credits on the wrong thing and they leave....then forget.",
    "The conventional acquisition fix is adding an onboarding intake form. Collect user information at sign-up, use it to retarget them, hope they return. Which is fine, except you're now spending marketing resources on people who already left.",
    'So instead of trying to rethink the whole product UI to solve the cold start slate, we looked into what we were already collecting at sign-up: org size, work domain, and intended use.',
    "Someone is literally telling you exactly who they are and what they need at the most critical moment, and you've been using it to send them an email after they're gone?! So we fixed it.",
    'We built a background agent that takes that signup data and uses it to generate the first prompt a user sees, already shaped around their context, their company, what they told us they needed. We also kept our minimal chat UI.',
    'Results? Activation rate (sign up to usage) went up to 82.2%, the day it shipped.',
    "The cold start might be AI's most ubiquitous and boring problem. But the answer is not in a revamped UI, the answer is in repurposing the data hiding in plain sight.",
    'Shoutout to Ildar Anikin and Ekaterina Starodumova',
].join('\n\n')

export const LINKEDIN_SHAWN_CHAUHAN_NO_QUOTE_POST_URL =
    'https://www.linkedin.com/feed/update/urn:li:share:7475148172114284544/'
export const LINKEDIN_XUELAI_ROBIN_WANG_QUOTE_POST_URL =
    'https://www.linkedin.com/posts/xuelai-robin-wang-bb61b378_agentx-multi-agent-and-eval-framework-activity-7474903468013703168-JsH7'
export const LINKEDIN_XUELAI_ROBIN_WANG_QUOTED_POST_URL =
    'https://www.linkedin.com/feed/update/urn:li:share:7474739366062448640/'
export const LINKEDIN_SHAWN_CHAUHAN_NO_QUOTE_HTML_FIXTURE_PATH = resolve(
    TEST_DIR,
    'linkedin-7475148172114284544-no-quote.html',
)
export const LINKEDIN_XUELAI_ROBIN_WANG_QUOTE_HTML_FIXTURE_PATH = resolve(
    TEST_DIR,
    'linkedin-7474903468013703168-has-quote.html',
)

export const LINKEDIN_IVO_BETKE_VIDEO_POST_URL =
    'https://www.linkedin.com/feed/update/urn:li:ugcPost:7476013941580533760/'
export const LINKEDIN_IVO_BETKE_VIDEO_ACTIVITY_ID = '7476013942478147584'
export const LINKEDIN_IVO_BETKE_VIDEO_EMBED_URL = `https://www.linkedin.com/embed/feed/update/urn:li:activity:${LINKEDIN_IVO_BETKE_VIDEO_ACTIVITY_ID}?compact=true`
export const LINKEDIN_IVO_BETKE_PROFILE_URL =
    'https://de.linkedin.com/in/ibetke'
export const LINKEDIN_IVO_BETKE_VIDEO_DESCRIPTION =
    'S01E02 of I Attract Miracles is live! Listen to Jason M. and me talking about zero knowledge proof machine learning.'
export const LINKEDIN_IVO_BETKE_VIDEO_HEADLINE =
    'S01E02 of I Attract Miracles is live!'
export const LINKEDIN_IVO_BETKE_VIDEO_PUBLISHED_AT = '2026-06-25T20:50:21.481Z'
export const LINKEDIN_IVO_BETKE_VIDEO_URL =
    'https://dms.licdn.com/playlist/vid/v2/D4E05AQE-p-gfB8Vwnw/mp4-720p-30fp-crf28/B4EZ7_t_67IkB8-/0/1782406714095?e=2147483647&v=beta&t=video-token'
export const LINKEDIN_IVO_BETKE_VIDEO_THUMBNAIL_URL =
    'https://media.licdn.com/dms/image/v2/D4E05AQE-p-gfB8Vwnw/videocover-high/B4EZ7_t_67IkBM-/0/1782406711124?e=2147483647&v=beta&t=thumbnail-token'
export const LINKEDIN_IVO_BETKE_VIDEO_TRANSCRIPTION_FIXTURE_PATH = resolve(
    TEST_DIR,
    'linkedin-7476013942478147584.cloudflare-transcription.json',
)

export function loadLinkedInIvoBetkeVideoTranscriptionFixture(): MediaTranscriptionResponse {
    const transcription = JSON.parse(
        readRequiredTextFixture(
            LINKEDIN_IVO_BETKE_VIDEO_TRANSCRIPTION_FIXTURE_PATH,
            'LinkedIn video transcription fixture is missing',
        ),
    ) as MediaTranscriptionResponse
    const firstSegment = transcription.segments?.find(
        (segment) => segment.text?.trim().length,
    )
    if (!firstSegment) {
        throw new Error(
            'LinkedIn video transcription fixture is missing transcript segments',
        )
    }

    return transcription
}

export function loadLinkedInShawnChauhanNoQuoteHtmlFixture(): string {
    return readRequiredTextFixture(
        LINKEDIN_SHAWN_CHAUHAN_NO_QUOTE_HTML_FIXTURE_PATH,
        'LinkedIn Shawn Chauhan no-quote HTML fixture is missing',
    )
}

export function loadLinkedInXuelaiRobinWangQuoteHtmlFixture(): string {
    return readRequiredTextFixture(
        LINKEDIN_XUELAI_ROBIN_WANG_QUOTE_HTML_FIXTURE_PATH,
        'LinkedIn Xuelai Robin Wang quote HTML fixture is missing',
    )
}

export function loadLinkedInDimaDurahPostHtmlFixture(): string {
    const jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'SocialMediaPosting',
        '@id': LINKEDIN_DIMA_DURAH_POST_ID,
        datePublished: LINKEDIN_DIMA_DURAH_PUBLISHED_AT,
        headline: LINKEDIN_DIMA_DURAH_HEADLINE,
        articleBody: LINKEDIN_DIMA_DURAH_ARTICLE_BODY,
        commentCount: 3,
        author: {
            '@type': 'Person',
            name: 'Dima Durah',
            url: LINKEDIN_DIMA_DURAH_PROFILE_EXTERNAL_ID,
            image: {
                '@type': 'ImageObject',
                url: LINKEDIN_DIMA_DURAH_PROFILE_AVATAR_URL,
            },
            followerCount: 3062,
        },
        image: {
            '@type': 'ImageObject',
            url: LINKEDIN_DIMA_DURAH_POST_IMAGE_URL,
        },
        interactionStatistic: [
            {
                '@type': 'InteractionCounter',
                interactionType: 'http://schema.org/LikeAction',
                userInteractionCount: 10,
            },
            {
                '@type': 'InteractionCounter',
                interactionType: 'https://schema.org/CommentAction',
                userInteractionCount: 3,
            },
        ],
        hasPart: {
            '@type': 'WebPageElement',
            isAccessibleForFree: false,
            cssSelector: '.details',
        },
    }

    return `<!doctype html>
<html lang="en">
<head>
    <meta name="pageKey" content="d_public_post">
    <link rel="canonical" href="${LINKEDIN_DIMA_DURAH_POST_ID}">
    <meta property="og:title" content="${LINKEDIN_DIMA_DURAH_HEADLINE}">
    <meta property="og:description" content="${LINKEDIN_DIMA_DURAH_OG_DESCRIPTION}">
    <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
</head>
<body>
    <main>
        <article>${LINKEDIN_DIMA_DURAH_ARTICLE_BODY}</article>
        <p>Agree &amp; Join LinkedIn</p>
    </main>
</body>
</html>`
}

export function loadLinkedInDimaDurahProfileHtmlFixture(): string {
    const jsonLd = {
        '@context': 'http://schema.org',
        '@graph': [
            {
                '@context': 'http://schema.org',
                '@type': 'Person',
                image: {
                    '@type': 'ImageObject',
                    contentUrl: LINKEDIN_DIMA_DURAH_PROFILE_PAGE_AVATAR_URL,
                },
                name: 'Dima D.',
                sameAs: LINKEDIN_DIMA_DURAH_PROFILE_EXTERNAL_ID,
                url: LINKEDIN_DIMA_DURAH_PROFILE_EXTERNAL_ID,
                interactionStatistic: {
                    '@type': 'InteractionCounter',
                    interactionType: 'https://schema.org/FollowAction',
                    name: 'Follows',
                    userInteractionCount: 3148,
                },
                description: LINKEDIN_DIMA_DURAH_PROFILE_DESCRIPTION,
            },
        ],
    }

    return `<!doctype html>
<html lang="en">
<head>
    <title>Dima D. - Germany | Professional Profile | LinkedIn</title>
    <meta property="og:title" content="Dima D. - Germany | Professional Profile | LinkedIn">
    <meta property="og:description" content="${LINKEDIN_DIMA_DURAH_PROFILE_DESCRIPTION}">
    <meta property="og:image" content="${LINKEDIN_DIMA_DURAH_PROFILE_PAGE_AVATAR_URL.replace(/&/g, '&amp;')}">
    <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
</head>
<body><main><h1>Dima D.</h1></main></body>
</html>`
}

export function loadLinkedInIvoBetkeVideoObjectHtmlFixture(): string {
    const jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'VideoObject',
        name: `${LINKEDIN_IVO_BETKE_VIDEO_HEADLINE} | Ivo Betke`,
        headline: LINKEDIN_IVO_BETKE_VIDEO_HEADLINE,
        description: LINKEDIN_IVO_BETKE_VIDEO_DESCRIPTION,
        uploadDate: LINKEDIN_IVO_BETKE_VIDEO_PUBLISHED_AT,
        datePublished: LINKEDIN_IVO_BETKE_VIDEO_PUBLISHED_AT,
        thumbnailUrl: LINKEDIN_IVO_BETKE_VIDEO_THUMBNAIL_URL,
        contentUrl: LINKEDIN_IVO_BETKE_VIDEO_URL,
        embedUrl: LINKEDIN_IVO_BETKE_VIDEO_EMBED_URL,
        creator: {
            '@type': 'Person',
            name: 'Ivo Betke',
            url: LINKEDIN_IVO_BETKE_PROFILE_URL,
            interactionStatistic: {
                '@type': 'InteractionCounter',
                interactionType: 'http://schema.org/FollowAction',
                userInteractionCount: 15321,
            },
        },
        interactionStatistic: [
            {
                '@type': 'InteractionCounter',
                interactionType: 'http://schema.org/LikeAction',
                userInteractionCount: 2,
            },
            {
                '@type': 'InteractionCounter',
                interactionType: 'https://schema.org/CommentAction',
                userInteractionCount: 0,
            },
        ],
    }

    return `<!doctype html>
<html lang="en">
<head>
    <meta name="pageKey" content="d_public_post">
    <link rel="canonical" href="https://www.linkedin.com/posts/ibetke_video-activity-${LINKEDIN_IVO_BETKE_VIDEO_ACTIVITY_ID}-test">
    <meta property="og:description" content="${LINKEDIN_IVO_BETKE_VIDEO_DESCRIPTION}">
    <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
</head>
<body>
    <main>
        <h1>${LINKEDIN_IVO_BETKE_VIDEO_HEADLINE}</h1>
    </main>
</body>
</html>`
}

export function loadLinkedInMissingSocialMediaPostingHtmlFixture(): string {
    return `<!doctype html>
<html lang="en">
<head>
    <meta name="pageKey" content="d_public_post">
    <script type="application/ld+json">${JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: 'LinkedIn',
    })}</script>
</head>
<body>LinkedIn public page without a post payload.</body>
</html>`
}

export function loadLinkedInUnavailableHtmlFixture(): string {
    return `<!doctype html>
<html lang="en">
<head><title>LinkedIn</title></head>
<body>This page doesn't exist or is unavailable.</body>
</html>`
}

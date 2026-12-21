import type { ContentEntity } from '@app/common/features/page-interactions/types'
import {
    LANDING_DEMO_WEB_SOURCE_URL,
    LANDING_DEMO_YOUTUBE_VIDEO_ID,
} from '@/features/content-viewer/backends/web/demo-pages'
import tiktokTranscript from './tiktok-transcript.json'
import type { PreviewEntityBuilderContext } from './preview-pages-context'

export function createOpeningPreviewEntities(
    context: PreviewEntityBuilderContext,
): ContentEntity[] {
    const {
        tags: { energy, reading, ai, research, ideas, longevity, marketing },
        imageUrl,
        base,
        sourceLink,
        page,
        webContentId,
        youtubeContentId,
        youtubeSourceUrl,
        profileId,
        michelle,
    } = context

    return [
        {
            ...base(energy, research, youtubeContentId),
            type: 'youtube',
            title: 'How I Learned to Stop Worrying and Love Nuclear Waste',
            url: youtubeSourceUrl,
            external_id: LANDING_DEMO_YOUTUBE_VIDEO_ID,
            description:
                "How dangerous is nuclear waste? What are we doing with it? What should we do with it? How long do I have to wait until I can cuddle with it and watch a movie together? Grab your geiger counter and jump into this cinematic journey to answer all the questions about with the world's most mysterious byproduct.",
            channel_title: 'Decouple Media',
            media: [
                {
                    type: 'video',
                    thumbnail: {
                        type: 'image',
                        original_url: imageUrl('hero-preview/decouple.jpg'),
                    },
                },
            ],
            published_at: 1680114725000,
            channel_id: 'UCKKlj_Qf3f6Op0vexKMK7Qw',
            channel_avatar_path:
                'avatars/youtube-channel/9cf20691-14bd-5586-b669-6f75aeb3714d',
        },
        {
            ...base(longevity, research),
            ...sourceLink(
                'https://www.tiktok.com/@_bryan_johnson_/video/7241733419040853290',
            ),
            type: 'tiktok',
            external_id: '7241733419040853290',
            description:
                'You can slow your speed of aging. A baby step to start Blueprint.',
            author: {
                key: '_bryan_johnson_',
                id: '7048338684483552262',
                nickname: 'immortal unc',
                uniqueId: '_bryan_johnson_',
                avatarMedium: imageUrl(
                    'hero-preview/bryan-johnson-avatar.webp',
                ),
            },
            media: [
                {
                    type: 'video',
                    thumbnail: {
                        type: 'image',
                        original_url: imageUrl(
                            'hero-preview/bryan-johnson.webp',
                        ),
                    },
                },
            ],
        },
        {
            ...base(marketing, ideas),
            ...sourceLink('https://www.instagram.com/reels/Db1USzsMNnZ/'),
            type: 'instagram',
            external_id: 'Db1USzsMNnZ',
            author_name: 'Jens Heitmann',
            author_handle: 'jens.heitmann',
            author_profile_picture_url: imageUrl(
                'hero-preview/jens-heitmann.jpg',
            ),
            shortcode: 'Db1USzsMNnZ',
            instagram_kind: 'reel',
            caption:
                'You can turn any YouTube tutorial into a working Claude Code agent by using this custom skill setup.',
            media: [
                {
                    type: 'video',
                    thumbnail: {
                        type: 'image',
                        original_url: imageUrl(
                            'hero-preview/tutorial-agent.jpg',
                        ),
                    },
                },
            ],
        },
        {
            ...base(reading, ideas, webContentId),
            type: 'web',
            title: 'Meditations on Moloch',
            ...page(LANDING_DEMO_WEB_SOURCE_URL),
            description:
                'I. Allen Ginsberg’s famous poem on Moloch:What sphinx of cement and aluminum bashed open their skulls and ate up their brains and imagination? Moloch! Solitude! Filth! Ugliness! Ashcans and u…',
        },
        {
            ...base(energy, research),
            ...sourceLink('https://x.com/energybants'),
            type: 'twitterProfile',
            external_id: 'energybants',
            author_name: 'Mark Nelson',
            author_handle: 'energybants',
            author_id: '3337913081',
            description:
                'Building nuclear. Chief of Staff @TheNuclearCo. Prev: @RadiantEnergyG @envprogress @cambridge_eng @run4okstate',
            media: [
                {
                    type: 'avatar',
                    original_url: imageUrl(
                        'hero-preview/mark-nelson-avatar.webp',
                    ),
                },
                {
                    type: 'banner',
                    original_url: imageUrl(
                        'hero-preview/mark-nelson-banner.webp',
                    ),
                },
            ],
        },
        {
            ...base(ai, research),
            ...sourceLink('https://arxiv.org/pdf/2304.03442.pdf'),
            type: 'pdf',
            title: 'Generative Agents: Interactive Simulacra of Human Behavior',
            image_url: imageUrl('hero-preview/generative-agents.webp'),
        },
        {
            ...base(energy, research),
            ...sourceLink(
                'https://www.reddit.com/r/nuclear_memes/comments/reuvoc/',
            ),
            type: 'reddit',
            external_id: 'reddit:nuclear_memes:reuvoc',
            title: "Each spent fuel cask represents 2 million tonnes of CO2 that weren't emitted",
            author_name: 'whatisnuclear',
            author_handle: 'u/whatisnuclear',
            author_favicon_url: imageUrl('hero-preview/what-is-nuclear.png'),
            text: '',
            permalink: '/r/nuclear_memes/comments/reuvoc/',
            subreddit_name: 'nuclear_memes',
            subreddit_id: 't5_nuclear_memes',
            media: [
                {
                    type: 'image',
                    original_url: imageUrl('hero-preview/casks.webp'),
                },
            ],
        },
        {
            ...base(marketing, ideas),
            ...sourceLink(
                'https://www.lennysnewsletter.com/p/how-duolingo-reignited-user-growth',
            ),
            type: 'substack',
            external_id:
                'lennysnewsletter.com--p--how-duolingo-reignited-user-growth',
            title: 'How Duolingo reignited user growth',
            description:
                "The story behind Duolingo's 350% growth acceleration, leaderboards, streaks, notifications, and their innovative growth model",
            published_at: 1677589271000,
            normalized_url:
                'lennysnewsletter.com/p/how-duolingo-reignited-user-growth',
            image_url: imageUrl('hero-preview/duolingo.webp'),
        },
        {
            ...base(longevity, research),
            ...sourceLink('https://x.com/MartinBJensen'),
            type: 'twitterProfile',
            external_id: 'martinbjensen',
            author_name: 'Martin Borch Jensen',
            author_handle: 'MartinBJensen',
            author_id: '2660508727',
            description:
                'Longevity Industrialized.\n@GordianBio: pooled in vivo screening for therapeutic abundance.\n@NornGroup, @impetusgrants: 501c3 addressing bottlenecks to progress.',
            media: [
                {
                    type: 'avatar',
                    original_url: imageUrl('hero-preview/martin-avatar.webp'),
                },
                {
                    type: 'banner',
                    original_url: imageUrl('hero-preview/martin-banner.webp'),
                },
            ],
        },
        {
            ...base(ai, research),
            ...sourceLink(
                'https://www.tiktok.com/@tjrobertson52/video/7689896401429351694',
            ),
            type: 'tiktok',
            external_id: '7689896401429351694',
            description:
                'How to get Claude to write better skills: give it this video and let it build your meta skill #ClaudeAI #AIAgents #AISkills',
            author: {
                key: 'tjrobertson52',
                id: '7200957132317295659',
                nickname: 'TJ Robertson',
                uniqueId: 'tjrobertson52',
                avatarMedium: imageUrl('hero-preview/tj-robertson-avatar.webp'),
            },
            media: [
                {
                    type: 'video',
                    thumbnail: {
                        type: 'image',
                        original_url: imageUrl(
                            'hero-preview/tj-robertson.webp',
                        ),
                    },
                    transcript_status: 'available',
                    transcript: tiktokTranscript,
                },
            ],
        },
        {
            ...base(reading, ideas, profileId),
            type: 'linkedinProfile',
            ...sourceLink('https://de.linkedin.com/in/michelle-kuepper'),
            title: 'Michelle Kuepper',
            author_name: 'Michelle Kuepper',
            author_handle: 'michelle-kuepper',
            description:
                'I am an experienced communications expert who has worked in public relations, corporate…',
            follower_count: 2320,
            external_id: 'https://de.linkedin.com/in/michelle-kuepper',
            author_avatar_url: michelle,
            media: [{ type: 'avatar', original_url: michelle }],
        },
    ]
}

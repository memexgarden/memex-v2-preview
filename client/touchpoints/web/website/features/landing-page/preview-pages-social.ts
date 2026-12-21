import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { PreviewEntityBuilderContext } from './preview-pages-context'

export function createSocialPreviewEntities(
    context: PreviewEntityBuilderContext,
): ContentEntity[] {
    const {
        tags: { energy, reading, ai, research, ideas, longevity, marketing },
        imageUrl,
        base,
        sourceLink,
        companyId,
        vyld,
        vyldBanner,
    } = context

    return [
        {
            ...base(marketing, ideas),
            ...sourceLink(
                'https://www.linkedin.com/feed/update/urn:li:ugcPost:7495442394763423745/',
            ),
            type: 'linkedin',
            external_id:
                'linkedIn:https://www.linkedin.com/posts/charlotte-sophie-schmitt_last-year-we-published-hundreds-of-ai-written-activity-7495442828794437632-FS1Z',
            title: "Last year we published hundreds of AI-written SEO pages, and zero of them made it into Google's top ten.",
            author_name: 'Charlotte Schmitt',
            author_handle: 'charlotte-sophie-schmitt',
            author_id: 'https://ch.linkedin.com/in/charlotte-sophie-schmitt',
            text: 'Last year we published hundreds of AI-written SEO pages, and zero of them made it into Google\'s top ten.\n\nNow on the same domain, written with the help of the same AI tools, we rank number one for "social listening tools." \n\nA keyword where advertisers pay $11 for a single click, and the page brings in around 2,500 organic visits a month on its own.\n\nWhat we changed is the data the AI reads before it writes: live search volumes and SERPs from an SEO API (Ahrefs or DataForSEO), plus verbatim quotes from real users on Reddit, Hacker News and X, each one linked back to its source (Octolens). \n\nIn the video I run you through the steps.\n\nThe whole process is also open source as a skill file, so you can run it yourself. The skill is linked in the comments.',
            author_url: 'https://ch.linkedin.com/in/charlotte-sophie-schmitt',
            published_at: 1787052828930,
            author_follower_count: 5123,
            author_avatar_url: imageUrl('hero-preview/seo-avatar.webp'),
            media: [
                {
                    type: 'video',
                    thumbnail: {
                        type: 'image',
                        original_url: imageUrl('hero-preview/seo.webp'),
                    },
                },
            ],
        },
        {
            ...base(longevity, research),
            type: 'image',
            description:
                "Text: Replacing 3% of energy from animal protein with plant protein increased one's odds of healthy aging by 38%. NUMBER 03\nDescription: dark green background, white bold text, yellow highlight bars, health statistics, protein nutrition, healthy aging research, infographic slide",
            original_url: imageUrl('hero-preview/plant-protein.webp'),
            mime_type: 'image/webp',
        },
        {
            ...base(energy, research),
            ...sourceLink(
                'https://brief.bismarckanalysis.com/p/the-rising-chinese-nuclear-industry',
            ),
            type: 'substack',
            external_id:
                'brief.bismarckanalysis.com--p--the-rising-chinese-nuclear-industry',
            title: 'The Rising Chinese Nuclear Industry',
            description:
                'China has built up its civil nuclear fleet from nothing to second worldwide. It is on track to become the world’s largest producer of nuclear power, yet it won’t lead a nuclear energy revolution.',
            published_at: 1684933273000,
            normalized_url:
                'brief.bismarckanalysis.com/p/the-rising-chinese-nuclear-industry',
            image_url: imageUrl('hero-preview/nuclear-industry.webp'),
        },
        {
            ...base(longevity, research),
            ...sourceLink('https://www.instagram.com/bryanjohnson_/'),
            type: 'instagramProfile',
            external_id: 'bryanjohnson_',
            author_name: 'Bryan Johnson',
            author_handle: 'bryanjohnson_',
            author_id: '1790832913',
            description: 'we may be the first generation who won’t die.',
            follower_count: 2788203,
            following_count: 28,
            media: [
                {
                    type: 'avatar',
                    original_url: imageUrl('hero-preview/bryan-avatar.webp'),
                },
            ],
        },
        {
            ...base(marketing, ideas),
            ...sourceLink('https://x.com/pmitu/status/2089989746827407822'),
            type: 'twitter',
            external_id: '2089989746827407822',
            author_name: 'Paul Mit',
            author_handle: 'pmitu',
            text: 'the truth about marketing:\n\nno one will pay you if no one knows you exist\n\n(even if your product is cool)',
            published_at: 1787127360000,
            media: [],
            author_profile_image_url: imageUrl(
                'hero-preview/paul-mit-avatar.webp',
            ),
        },
        {
            ...base(research, reading),
            ...sourceLink(
                'https://www.youtube.com/channel/UCHnyfMqiRRG1u-2MsSQLbXA',
            ),
            type: 'youtubeChannel',
            external_id: 'UCHnyfMqiRRG1u-2MsSQLbXA',
            title: 'Veritasium',
            description:
                'An element of truth - videos about science, education, and anything else we find interesting.',
            channel_handle: '@veritasium',
            media: [
                {
                    type: 'avatar',
                    original_url: imageUrl(
                        'hero-preview/veritasium-avatar.webp',
                    ),
                    asset_id: 'UCHnyfMqiRRG1u-2MsSQLbXA',
                },
                {
                    type: 'banner',
                    original_url: imageUrl(
                        'hero-preview/veritasium-banner.webp',
                    ),
                    asset_id: 'UCHnyfMqiRRG1u-2MsSQLbXA',
                },
            ],
        },
        {
            ...base(marketing, ideas),
            ...sourceLink('https://www.kieranflanagan.io'),
            type: 'substackPublication',
            external_id: 'https://www.kieranflanagan.io/feed',
            title: 'Kieran’s Substack - The AI Marketing Generalist',
            author_name: 'Kieran Flanagan',
            description:
                'Turn AI into results. Join smart marketers getting 10X results with AI - insights and use cases in your inbox every week. Click to read Kieran’s Substack - The AI Marketing Generalist, by Kieran Flanagan, a Substack publication with tens of thousands of subscribers.',
            feed_url: 'https://www.kieranflanagan.io/feed',
            site_url: 'https://www.kieranflanagan.io',
            source_platform: 'substack',
            avatar_path:
                'images/avatars/substack/e0b4435c-7e6f-5894-9ec3-8f29a1aa3883',
        },
        {
            ...base(marketing, ideas),
            ...sourceLink('https://www.facebook.com/reel/8419613908096278'),
            type: 'facebook',
            external_id: 'fb:reel:8419613908096278',
            author_name: 'Zita | Content Marketing',
            author_id: '17841411705513301',
            text: 'Day 9 - How to create 100 scripts in 1 hour using AI\n\n#contentmarketing #contentstrategy #contenttips',
            published_at: 1725283612000,
            post_id: '18006161594428373',
            video_id: '8419613908096278',
            author_profile_picture_url: imageUrl(
                'hero-preview/zita-avatar.webp',
            ),
            media: [
                {
                    type: 'video',
                    thumbnail: {
                        type: 'image',
                        original_url: imageUrl('hero-preview/zita.webp'),
                    },
                },
            ],
        },
        {
            ...base(energy, research),
            ...sourceLink(
                'https://www.iaea.org/newscenter/news/what-are-small-modular-reactors-smrs',
            ),
            type: 'web',
            external_id:
                'iaea.org--newscenter--news--what-are-small-modular-reactors-smrs',
            title: 'What are Small Modular Reactors (SMRs)? | IAEA',
            description:
                'Small modular reactors (SMRs) are advanced nuclear reactors that produce up to 300 MW(e) of low-carbon electricity, which is about one-third of the generating capacity of traditional nuclear power reactors.',
            published_at: 1694584800000,
            normalized_url:
                'iaea.org/newscenter/news/what-are-small-modular-reactors-smrs',
            image_url: imageUrl('hero-preview/small-reactors.webp'),
        },
        {
            ...base(research, ideas, companyId),
            type: 'linkedinCompany',
            ...sourceLink('https://www.linkedin.com/company/vyld'),
            title: 'Vyld',
            description:
                'Vyld is developing radically sustainable, marine biodegradable and healthy absorbent products from seaweed.',
            name: 'Vyld',
            canonical_url: 'https://www.linkedin.com/company/vyld',
            slogan: 'Ocean Saving. Period.',
            website: 'http://www.vyldness.de',
            industry: 'Biotechnology Research',
            company_size: '2-10 employees',
            headquarters: 'Berlin',
            external_id: 'https://www.linkedin.com/company/vyld',
            media: [
                { type: 'avatar', original_url: vyld },
                { type: 'banner', original_url: vyldBanner },
            ],
        },
        {
            ...base(ai, research),
            ...sourceLink('https://www.youtube.com/shorts/OpzBNkh2C5w'),
            type: 'youtubeShorts',
            external_id: 'OpzBNkh2C5w',
            title: 'GAME OVER?! -A.I. "Noyron" Builds REAL Rocket Engine',
            channel_title: 'Motor Explorer',
            channel_id: 'UCoo0Bg4KMLADhe8M96fpWYQ',
            description:
                'UAE-based LEAP71 tested a 5 kN Kerolox rocket engine thruster generated through Noyron RP, its Large Computational Engineering Model. This engine was designed without the use of CAD software, generated completely autonomously, and outputted on PicoGK, LEAP71’s open-source geometry kernel. It was then 3D printed in copper by AMCM.',
            published_at: 1720500728000,
            channel_avatar_path:
                'avatars/youtube-channel/72ae3101-8f3b-5847-b7e1-4c1b8412836f',
            media: [
                {
                    type: 'video',
                    thumbnail: {
                        type: 'image',
                        original_url: imageUrl('hero-preview/engineering.webp'),
                    },
                    duration: 46,
                },
            ],
        },
        {
            ...base(longevity, research),
            ...sourceLink('https://x.com/jefftangx/status/2090916311559753800'),
            type: 'twitter',
            external_id: '2090916311559753800',
            author_name: 'Jeff Tang',
            author_handle: 'jefftangx',
            text: 'SS-31 just made @xprize Healthspan finals\n\n$1M to test it as an anti-aging drug\n\nUp to $81M if they reverse 20 years of muscle, brain, and immune function\n\nWith SS-31 and MOTS-c, we might be entering a mitochondrial golden age',
            published_at: 1787348270000,
            media: [],
            author_profile_image_url: imageUrl(
                'hero-preview/jeff-tang-avatar.webp',
            ),
        },
        {
            ...base(research, reading),
            ...sourceLink('https://www.reddit.com/r/PKMS/'),
            type: 'subreddit',
            external_id: 'subreddit:pkms',
            title: 'PKMS',
            description:
                'Personal Knowledge Management (PKM) includes methods and tools used for individuals to classify, store, and organize the information they learn and experience in their daily lives. There are a few objectives to this, including improving memory/recollection and creativity/idea creation.\n\nPersonal Knowledge Management Systems (PKMS) include methods like the Zettlekasten System and digital tools such as [[Logseq]]. Mind mapping could also be considered a method of PKM.',
            subreddit_name: 'PKMS',
            subreddit_id: 't5_pkms',
            subscribers: 78363,
            media: [
                {
                    type: 'avatar',
                    original_url: imageUrl('hero-preview/pkms-avatar.webp'),
                },
                {
                    type: 'banner',
                    original_url: imageUrl('hero-preview/pkms-banner.webp'),
                },
            ],
        },
    ]
}

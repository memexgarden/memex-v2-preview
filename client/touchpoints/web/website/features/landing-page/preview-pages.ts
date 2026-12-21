import { createPreviewAssets } from './preview-assets'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import { generateUUID } from '@app/common/utils/generate-uuid'
import type {
    ChatMessageEntity,
    ContentEntity,
} from '@app/common/features/page-interactions/types'
import { createDemoTagEntity } from '@/features/demo-mode/shadow-store'
import type { PreviewLibrary } from '@/features/demo-mode/background/preview-search'
import { getLandingDemoContentConfigForOrigin } from './demo-content'
import type { PreviewEntityBuilderContext } from './preview-pages-context'
import { createOpeningPreviewEntities } from './preview-pages-opening'
import { createResearchPreviewEntities } from './preview-pages-research'
import { createSocialPreviewEntities } from './preview-pages-social'

const paragraph = (text: string) => ({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
})
const summary =
    'Nuclear waste is compact, but it stays hazardous for a long time. The key question is how to keep it isolated.\n\nSpent fuel first cools in water. It can then move into sealed dry casks. Deep geological storage adds a long-term barrier.\n\nCompare the waste from different energy sources per unit of electricity generated.'

export function createPreviewLibrary(): PreviewLibrary {
    const {
        webContentId,
        youtubeContentId,
        youtubeSourceUrl,
        youtubeSummaryChatThreadId,
    } = getLandingDemoContentConfigForOrigin(window.location.origin)
    const imageUrl = (file: string) =>
        new URL('/public/files/images/' + file, window.location.origin).href
    const profileId = generateUUID()
    const companyId = generateUUID()
    const { assets, michelle, vyld, vyldBanner } = createPreviewAssets(
        imageUrl,
        profileId,
        companyId,
    )
    const tags = [
        'Energy',
        'Reading list',
        'AI',
        'Research',
        'Ideas',
        'Longevity',
        'Marketing',
    ].map((name) => createDemoTagEntity({ id: generateUUID(), name }))
    const [energy, reading, ai, research, ideas, longevity, marketing] =
        tags.map((tag) => tag.id)
    const now = Date.now()
    let index = 0
    function base(tag: string, second?: string, id = generateUUID()) {
        const timestamp = now - index++ * 3600000
        return {
            id,
            created_at: timestamp,
            updated_at: timestamp,
            tag_ids: second ? [tag, second] : [tag],
        }
    }
    // These items have no account-backed reader document. Fake results
    // use the source URL when opened from the dashboard.
    function sourceLink(url: string) {
        return {
            isFake: true,
            url,
        }
    }
    function page(url: string) {
        return { url, normalized_url: normalizeUrl(url) }
    }
    function message(
        role: 'user' | 'assistant',
        text: string,
    ): ChatMessageEntity {
        return {
            id: generateUUID(),
            role,
            type: 'text',
            createdAt: new Date(now).toISOString(),
            content: {
                format: 2,
                parts: [{ type: 'text', text }],
                metadata: { memex: { editor_content: paragraph(text) } },
            },
        }
    }
    const entityContext: PreviewEntityBuilderContext = {
        tags: { energy, reading, ai, research, ideas, longevity, marketing },
        imageUrl,
        base,
        sourceLink,
        page,
        webContentId,
        youtubeContentId,
        youtubeSourceUrl,
        profileId,
        companyId,
        michelle,
        vyld,
        vyldBanner,
    }
    const entities: ContentEntity[] = [
        ...createOpeningPreviewEntities(entityContext),
        {
            ...base(marketing, ideas),
            ...sourceLink('https://www.youtube.com/watch?v=TUMjnmfsPeM'),
            type: 'youtube',
            external_id: 'TUMjnmfsPeM',
            title: 'Learn Copywriting in 76 Minutes – Harry Dry',
            channel_title: 'David Perell',
            channel_id: 'UC0a_pO439rhcyHBZq3AKdrw',
            description:
                "Harry is a master copywriter — and that’s not hyperbole. With Marketing Examples, he’s taught over 100,000 people how to write copy that rips. And guess what? You’re next. \n\nCopywriting is the wrapper of success for every company. It’s the difference between Snickers, the bestselling chocolate bar in the world (“You’re not you when you’re hungry”) and a chocolate bar that looked and tasted just like Snickers, but went out of business in 2006. (Ever had a Fuse bar? Yeah, neither have we.) \n\nGood copywriting burns into your brain, seeps into your guts. And in this episode, you’re going to learn how to write it. \n\nHarry and David get down-and-dirty with the most important principles of copywriting. You’ll learn “The Three Rules” of good copy. You’ll compare ads that worked with ads that didn’t. You’ll get an inside look into how Harry writes his copy, down to his favorite software and tea of choice. \n\nIf you want to grow your marketing skills, this is your Harry-sent solution. Come learn the art of masterful copywriting. \n\nSPEAKER LINKS:\nWebsite: https://marketingexamples.com/\nNewsletter: https://marketingexamples.com/newsletter\nTwitter: https://twitter.com/harrydry\nInstagram: https://www.instagram.com/marketing_examples/\nLinkedIn: https://uk.linkedin.com/in/harrydry\n\n00:00:00 Introduction\n00:01:57 Harry’s Three Rules\n00:03:20 Can I visualize it?\n00:06:15 Can I falsify it?\n00:08:46 “Imagine you can’t talk you can only point”\n00:09:55 Can nobody else say it?\n00:10:40 Why learn copywriting?\n00:13:55 Fire round!\n00:14:15 “They don’t write songs about Volvos”\n00:15:15 Athletic Greens is clean\n00:16:50 Apple's “1000 songs in your pocket”\n00:18:35 We love Volvo’s ads\n00:19:40 That legendary Economist ad! \n00:20:48 The line that created desire for diamonds\n00:21:46 You sit down. You write copy. What’s the process?!\n00:22:34 Piece 1 — “Who you’re talking to”\n00:24:40 Don’t write it on a Google Doc\n00:25:46 Piece 2 — “Having something to say”\n00:27:35 Piece 3 — “Saying it well”\n00:29:45 Harry writes an ad (with screen sharing)\n00:41:49 Harry explains another ad he wrote!\n00:43:34 Tesla’s Copywriting is Good\n00:45:02 “First line. Second line.”\n00:45:54 Facts. Facts. Facts!\n00:50:14 Harry’s Newsletter\n00:51:04 How’d you write a newsletter\n00:52:44 Every example has conflict\n00:53:16 Loom’s Positioning\n00:54:11 Every paragraph is two lines\n00:55:06 “Walk me thought this intro”\n00:56:44 How Harry writes simply\n00:57:22 Kaplan’s Law of Words\n00:57:50 The strength of an idea is inversely proportional to it’s scope\n00:58:49 A good paragraph is like a burrito\n01:00:39 Structure is wildly underrated\n01:03:24 Your standards are your work\n01:04:36 How do you create conflict in copy\n01:05:49 Why AI can’t write copy\n01:09:44 “Silence and action”\n01:11:29 Writing example (John Steinbeck)\n\nPODCAST LINKS: \nWebsite: https://writeofpassage.com/how-i-write\nApple: https://podcasts.apple.com/us/podcast/how-i-write/id1700171470\nSpotify: https://open.spotify.com/show/2DjMSboniFAeGA8v9NpoPv\n\nABOUT THE HOST: \nI’m David Perell and I’m a writer, teacher, and podcaster. I believe writing online is one of the biggest opportunities in the world today. For the first time in human history, everybody can freely share their ideas with a global audience. I seek to help as many people publish their writing online as possible.",
            published_at: 1721222007000,
            channel_avatar_path:
                'avatars/youtube-channel/c24a4f3f-4418-5050-9ad9-c1a35b936bcd',
            media: [
                {
                    type: 'video',
                    thumbnail: {
                        type: 'image',
                        original_url: imageUrl('hero-preview/copywriting.webp'),
                    },
                    duration: 4262,
                },
            ],
        },
        ...createSocialPreviewEntities(entityContext),
        ...createResearchPreviewEntities(entityContext),
        {
            ...base(marketing, ideas),
            ...sourceLink(
                'https://www.tiktok.com/@tjrobertson52/video/7616174808652467470',
            ),
            type: 'tiktok',
            external_id: '7616174808652467470',
            description:
                "I run a marketing agency and I'm telling you — agencies as we know them won't exist by 2027. AI already handles every task we do. The bottleneck isn't the tech, it's rebuilding the workflows. Full breakdown on my channel 👀 #digitalmarketingstrategy #aimarketingtools #MarketingAgency #FutureOfWork",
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
                        original_url: imageUrl('hero-preview/agency.webp'),
                    },
                },
            ],
        },
        {
            ...base(ai, research),
            ...sourceLink('https://arxiv.org/pdf/2401.02385.pdf'),
            type: 'pdf',
            title: 'TinyLlama: An Open-Source Small Language Model',
            image_url: imageUrl('hero-preview/tinyllama.webp'),
        },
        {
            ...base(longevity, research),
            type: 'image',
            description:
                'Text: HOW TO ENHANCE YOUR LONGEVITY\n1.) stay on the lighter end\n2.) keep low bodyfat\n3.) eat a healthy diet\n> lean protein sources\n> veggies\n> fruits\n> whole grains\n> healthy fats\n- ie. olive oil, canola oil, avocado oil, seed oils (yes seed oils mf)\nRP\n\nDescription: bald man, black t-shirt, brick wall background, wooden desk, infographic text overlay, longevity tips, health advice, pointing finger gesture, RP logo',
            original_url: imageUrl('hero-preview/longevity.webp'),
            mime_type: 'image/webp',
        },
        {
            ...base(marketing, ideas),
            ...sourceLink('https://www.facebook.com/reel/856806579224891'),
            type: 'facebook',
            external_id: 'fb:reel:856806579224891',
            author_name: 'Ava | Content Marketing | Social Media Management',
            author_id: '17841456570341668',
            text: 'How I increased the views on my reels in 30 days 📈 \n\nFollow Ava your business bestie for more education  ✅',
            published_at: 1722622749000,
            post_id: '18025923857468848',
            video_id: '856806579224891',
            author_profile_picture_url: imageUrl(
                'hero-preview/ava-avatar.webp',
            ),
            media: [
                {
                    type: 'video',
                    thumbnail: {
                        type: 'image',
                        original_url: imageUrl('hero-preview/ava.webp'),
                    },
                },
            ],
        },
        {
            ...base(longevity, research),
            ...sourceLink('https://www.youtube.com/shorts/1Ja_fqUehHA'),
            type: 'youtubeShorts',
            external_id: '1Ja_fqUehHA',
            title: 'My Hamstring Method #stayflexy',
            channel_title: 'MovementbyDavid',
            channel_id: 'UCM2ra7Od2jliHB9TLPKt76w',
            description:
                'Free eBooks: https://movementbydavid.com/ebooks/\n\nPremium Full Body Flexibility Plan: https://movementbydavid.myshopify.com/products/full-body-a-complete-flexibility-plan\n\nMy Free Newsletter: https://thestretch.beehiiv.com/\n\nPaid Programs: https://join.ganbarumethod.com/coaches/david-thurin/\n\nMy Second Channel:   @WorkoutsbyDavid  \n\nBUSINESS INQUIRIES: Contact@movementbydavid.com',
            published_at: 1696879931000,
            channel_avatar_path:
                'avatars/youtube-channel/55e2a125-fa60-5dea-8c0e-c298465e0f3c',
            media: [
                {
                    type: 'video',
                    thumbnail: {
                        type: 'image',
                        original_url: imageUrl('hero-preview/mobility.webp'),
                    },
                    duration: 60,
                },
            ],
        },
        {
            ...base(research, reading),
            ...sourceLink(
                'https://rumble.com/v7bikkk-why-the-british-economy-is-broken-patrick-boyle.html',
            ),
            type: 'rumble',
            external_id: 'rumble:v7bikkk',
            title: 'Why The British Economy Is Broken - Patrick Boyle',
            description:
                'Patrick Boyle explains what went wrong with the British economy in this clip from his TRIGGERnometry interview.',
            author_name: 'Triggernometry',
            author_url: 'https://rumble.com/c/Trigernometryshow',
            channel_avatar_url: imageUrl('hero-preview/trigger.jpg'),
            media: [
                {
                    type: 'video',
                    thumbnail: {
                        type: 'image',
                        original_url: imageUrl('hero-preview/boyle.jpg'),
                    },
                    duration: 990,
                },
            ],
        },
        {
            ...base(energy, ai, youtubeSummaryChatThreadId),
            type: 'chatThread',
            message_schema_version: 2,
            agent_state: {
                revision: 1,
                provider_runtime: {
                    provider: 'claude',
                    connection_id: 'preview',
                    session_binding_id: youtubeSummaryChatThreadId,
                    native_session_id: youtubeSummaryChatThreadId,
                    state_generation: 1,
                    runtime_version: '1',
                    adapter_version: '1',
                },
            },
            title: 'What happens to spent nuclear fuel?',
            reference_content_ids: [youtubeContentId],
            messages: [
                message('user', 'Summarize this video'),
                message('assistant', summary),
            ],
        },
    ]
    for (const entity of entities) {
        if ('image_url' in entity && entity.image_url)
            assets.set(entity.id, entity.image_url)
        if (entity.type === 'image' && entity.original_url) {
            entity.asset_id = entity.id
            assets.set(entity.id, entity.original_url)
        }
        if (entity.type === 'twitterProfile') {
            for (const entry of entity.media) {
                if (entry.original_url)
                    assets.set(
                        `images/${entry.type}s/twitter-profile/${entity.id}`,
                        entry.original_url,
                    )
            }
        }
    }
    const highlights = [
        {
            quote: 'Allen Ginsberg’s famous poem on Moloch:',
            note: 'Look for other ways writers turn an abstract problem into a character.',
        },
        {
            quote: 'Moloch whose mind is pure machinery!',
        },
        {
            quote: 'The implicit question is – if everyone hates the current system, who perpetuates it?',
            note: 'Who would have to move first, and what would it cost them?',
        },
        {
            quote: 'Every single citizen hates the system, but for lack of a good coordination mechanism it endures.',
        },
        {
            quote: 'From within the system, each individual step taken might be rational.',
            note: 'The dollar auction makes this concrete. Each bid protects the last one.',
        },
    ]
    for (const { quote, note } of highlights) {
        const selectorId = generateUUID()
        entities.push(
            {
                ...base(research, ideas, selectorId),
                type: 'selector',
                target_id: webContentId,
                selector_type: 'text_selector',
                quote,
                color: 1,
            },
            {
                ...base(ideas),
                type: 'annotation',
                text: note ?? '',
                content: {
                    type: 'doc',
                    content: [
                        {
                            type: 'memex-reference',
                            attrs: { contentId: selectorId },
                        },
                        ...(note ? paragraph(note).content : []),
                    ],
                },
                reference_content_ids: [webContentId, selectorId],
            },
        )
    }
    return { entities, tags, assets }
}

import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { PreviewEntityBuilderContext } from './preview-pages-context'

export function createResearchPreviewEntities(
    context: PreviewEntityBuilderContext,
): ContentEntity[] {
    const {
        tags: { reading, research, ideas, longevity, marketing },
        imageUrl,
        base,
        sourceLink,
        vyld,
    } = context

    return [
        {
            ...base(longevity, research),
            ...sourceLink('https://www.youtube.com/watch?v=4y3ARfulAi8'),
            type: 'youtube',
            external_id: '4y3ARfulAi8',
            title: 'Vitamin D and Omega-3 linked to Slower Aging - New Trial!',
            channel_title: 'Physionic',
            channel_id: 'UCj3p_1jOCJXB_L_we-DjLbA',
            description:
                "*JOIN THE PHYSIONIC INSIDERS [PREMIUM CONTENT]*\nJoin the Physionic Insiders: https://bit.ly/PhysionicInsiders2 \n\n*HEALTH AUTONOMY [COURSE]*\nLearn to Analyze & Apply Studies for Yourself: https://bit.ly/healthautonomy\n\n*JOIN THE COMMUNITY*\nJoin my Community [It’s Free!]: https://bit.ly/PhysionicCommunity2\n\n*EMAIL LIST*\n1-2 Weekly Email of Value [It’s Free!]: http://bit.ly/2AXIzK6\n\n*HIRE ME FOR CONSULTING:* \nConsulting: https://bit.ly/3dmUl2H \n\nCreated with Biorender\n\nNext Fish Oil Video: https://youtu.be/tX7xzzIhQgw?si=ju23CSP5sikItm-B\n\n0:00 - Introduction\n1:50 - Omega-3, Vitamin D, Exercise on Aging\n3:27 - Why certain results may be disappointing...\n5:28 - How much slower do people age?\n6:48 - Take-Aways/Dosing\n\nReferences\n[Study 395] Bischoff-Ferrari HA, Gängler S, Wieczorek M, et al. Individual and additive effects of vitamin D, omega-3 and exercise on DNA methylation clocks of biological aging in older adults from the DO-HEALTH trial. Nat Aging. Published online February 3, 2025. doi:10.1038/s43587-024-00793-y\n\nFunding/Conflicts: Mixed Funding [Seventh Research Framework Program of the European Commission; University of Zurich; DSM Nutritional Products, Roche Diagnostics, NESTEC, Pfizer, and Streuli Pharma // Potential Conflicts of Interest [Lead researcher has received grants and non-financial support from NESTEC, Pfizer Consumer Healthcare, and Streuli Pharma, as well as non-financial support from DSM Nutritional Products and Roche Diagnostics]\n\n********CRITIQUES, RULES, AND NOTES********\n\nBe aware of the following rules before posting comments:\n- Please do not post summaries of the video in the comments - it damages retention on the video and YouTube is less likely to promote it (these videos cost me a lot of money to produce). \n\nCritiques of my work are welcome! Please be aware of the following notes & rules before submitting critique:\n\nBe mindful that this content is not all encompassing on the subject at hand and is self-limited for brevity to reach a wider audience. Also, be aware that I receive hundreds of YouTube comments per day, so the only way your critique can be considered is if you follow the steps outlined below. Finally, YouTube auto-deletes links, so I do not see most comments with links attached. \n\nRULES:\nIf your comment is rude, you will be banned.\nIf your comment is not about the studies/topics at hand (i.e. extending to other outcomes not discussed) or offers critique with no scientific basis, it is unlikely to receive a response.\n\nIf you can follow these rules, I will try to address your critique and if there is merit, I will add an AMENDMENT to the content in question and pin it so everyone can see it (thank you!). \n\nPlease use the following link to submit your critique: https://bit.ly/PhysionicCritique\n\nDisclaimer: None of the information provided by this brand is a replacement for your physician's advice. This brand is information for the sake of knowledge and the options of choice it provides, not in any way a personalized prescription. Please consult your physician before making any health related changes. \n\n#agingprevention #agingprocess #aging",
            published_at: 1739192411000,
            channel_avatar_path:
                'avatars/youtube-channel/30336b4d-a2fd-5ff0-ae79-02208961cca2',
            media: [
                {
                    type: 'video',
                    thumbnail: {
                        type: 'image',
                        original_url: imageUrl('hero-preview/aging.webp'),
                    },
                    duration: 497,
                },
            ],
        },
        {
            ...base(research, reading),
            ...sourceLink('https://arxiv.org/pdf/2302.14070.pdf'),
            type: 'pdf',
            external_id:
                '7d132026257e0a10fb747eb8814e8ed8c9f66e8ab5c1100d37bead656469f015',
            title: 'The Search for Thermonuclear Transients from the Tidal Disruption of a White Dwarf by an Intermediate Mass Black Hole',
            published_at: 1677628800000,
            abstract:
                'This study investigates the possibility of thermonuclear transients resulting from the tidal disruption of white dwarfs (WDs) by intermediate mass black holes (IMBHs). Such events, termed Ia-TDEs, are predicted to occur when a WD undergoes tidal compression during a close encounter with a BH of mass less than approximately $10^5 ext{M}_{\\odot}$, triggering a thermonuclear explosion similar to a Type Ia supernova. Detecting these transients would provide evidence for the existence of IMBHs in low-mass dwarf galaxies. The authors conducted a systematic search of the Zwicky Transient Facility (ZTF) alert stream for nuclear transients in dwarf galaxies, identifying six potential Ia-TDE candidates. Among these, SN 2020lrt is highlighted as the most probable candidate due to its strong agreement with theoretical light curve and spectroscopic models. The host galaxies of these candidates possess stellar masses below $10^9 ext{M}_{\\odot}$. A parallel search for off-nuclear candidates yielded fewer robust results, reinforcing the hypothesis that Ia-TDEs originate from IMBHs located in galactic cores rather than occurring randomly throughout a galaxy. These findings establish a framework for future surveys to confirm Ia-TDEs and unambiguously discover IMBHs.',
            authors: ['Sebastian Gomez', 'Suvi Gezari'],
            page_count: 16,
            image_url: imageUrl('hero-preview/transients.webp'),
        },
        {
            ...base(marketing, ideas),
            ...sourceLink(
                'https://www.reddit.com/r/buildinpublic/comments/1sdq3e8/grew_my_saas_to_52kmonth_in_10_months_using/',
            ),
            type: 'reddit',
            external_id: 'reddit:buildinpublic:1sdq3e8',
            title: 'Grew my saas to $5.2k/month in 10 months using Reddit as my main channel. 9 things I wish someone had told me earlier',
            author_name: 'SureBobcat834',
            author_handle: 'u/SureBobcat834',
            text: '47 of my first 80 paying customers came from Reddit. not from posting "check out my tool," but from showing up in the right conversations at the right time. Here\'s what 10 months of doing this taught me.  \n  \n\\- The best leads aren\'t in posts. They\'re in comment sections. Someone writing "ugh, I\'ve been doing this manually for weeks, and it\'s killing me" buried in a 40-comment thread is a warmer lead than any post title. I started scanning comments specifically for phrases like "looking for," "alternative to," "anyone know," and "frustrated with." The people who comment are already invested in the conversation. They convert at a much higher rate than passive post readers.  \n  \n\\- You have about 2 hours before a high-intent thread goes cold. Reddit moves fast. A thread asking "how do you find potential customers without cold outreach?" is at peak engagement for roughly 2 hours after posting. By hour 6, nobody reads new replies. By hour 12, it\'s buried. I missed dozens of perfect threads early on because I was checking Reddit twice a day instead of monitoring the conversations that actually mattered.  \n  \n\\- helping someone publicly before DMing them changes everything. Reply to their thread with something genuinely useful first. no link, no pitch, just solve their immediate question. Then follow up in DMs with something like "hey, I actually built something that handles this if you want to try it." People who received help first converted at roughly 35%. cold DMs to strangers in the same threads converted at maybe 3%.  \n  \n\\- Small niche subreddits outperform large popular ones by a wide margin. My best converting subreddit has 14,000 members. My worst has 800,000. Big subs have more eyeballs but also more noise, more competition, and more people who are browsing, not buying. I get more paying customers from a 20-upvote post in a niche sub than a 200-upvote post in r/SaaS.  \n  \n\\- One subreddit ban costs you months of progress. I got banned from a subreddit early on for being too promotional. Not intentionally, I just didn\'t read the rules carefully enough and linked my product in a comment where self-promotion wasn\'t allowed. Rebuilding credibility in that community from a different account took almost 3 months. Now I read every sidebar before I type a single word.  \n  \n\\- Monday morning posts in B2B subs outperform every other time slot. I tracked this across 60+ posts. Monday 8-10 am EST consistently gets 2-3x the engagement of any other day. people are back at their desks, scrolling while their coffee kicks in, and actually thinking about work problems. Friday afternoon posts disappear immediately.  \n  \n\\- Sharing what went wrong gets more DMs than sharing wins. Every time I write about something that failed or money I wasted, my inbox fills up. People DM saying "same thing happened to me, what did you do instead?" wins get upvotes. failures start real conversations. conversations convert.  \n  \n\\- Your first 5 replies in a subreddit should contain zero links. Just answer questions, share relevant experience, and add something useful. earn the right to eventually mention what you built. People check your post history when you comment. If your last 10 comments are all product links, nobody trusts you, and mods will flag you fast.  \n  \n\\- Track which threads you commented on and follow up 3-5 days later. Most founders reply once and move on forever. I keep a simple spreadsheet with the thread URL, what I said, and a reminder to check back. 3-5 days later, I reply to anyone who responded and answer follow-up questions. Those second-touch interactions convert at almost 2x the rate of first replies.  \n  \nWhat didn\'t work: I tried cross-posting identical content across 6+ subreddits at once. Reddit\'s algorithm buried all of them, and I got flagged as spam in two communities. I also spent 3 weeks trying to grow on Indie Hackers instead and got essentially zero traction there. The audience overlaps with Reddit, but the format rewards 2,000-word essays over quick tactical posts, and I wasn\'t willing to spend 8 hours per piece when a focused Reddit thread took 45 minutes and generated more leads.  \n  \nedit: a few people asking what tool I use to monitor Reddit conversations and score leads by intent. [here](https://linkeddit.com/) if you\'re curious.  \n  \nIf you\'re building something right now and haven\'t tried reddit as a channel yet, pick one subreddit this week. spend 30 minutes a day for 5 days just reading and replying. Don\'t link anything. Just help. Then come back and tell me what happened.',
            permalink:
                '/r/buildinpublic/comments/1sdq3e8/grew_my_saas_to_52kmonth_in_10_months_using/',
            subreddit_name: 'buildinpublic',
            subreddit_id: 't5_34ital',
            author_favicon_url: imageUrl(
                'hero-preview/reddit-growth-avatar.webp',
            ),
            media: [
                {
                    type: 'image',
                    original_url: imageUrl('hero-preview/reddit-growth.webp'),
                },
            ],
        },
        {
            ...base(marketing, ideas),
            ...sourceLink('https://x.com/christina_p'),
            type: 'twitterProfile',
            external_id: 'christina_p',
            author_name: 'Christina Pashialis',
            author_handle: 'christina_p',
            author_id: '19900171',
            description:
                '🚀  Marketing & community for B2Bs\n✏️ http://contentuk.co: content community \n🤝 http://meetup.com/contentuk: london content meetups',
            media: [
                {
                    type: 'avatar',
                    original_url: imageUrl(
                        'hero-preview/christina-avatar.webp',
                    ),
                },
                {
                    type: 'banner',
                    original_url: imageUrl(
                        'hero-preview/christina-banner.webp',
                    ),
                },
            ],
        },
        {
            ...base(longevity, research),
            ...sourceLink('https://www.instagram.com/p/DaOJhJIklSi'),
            type: 'instagram',
            external_id: 'DaOJhJIklSi',
            author_name: 'bryanjohnson_',
            author_handle: 'bryanjohnson_',
            shortcode: 'DaOJhJIklSi',
            instagram_kind: 'post',
            caption: 'it’s #1',
            author_profile_picture_url: imageUrl(
                'hero-preview/bryan-avatar.webp',
            ),
            media: [
                {
                    type: 'image',
                    original_url: imageUrl('hero-preview/blueprint.webp'),
                },
                {
                    type: 'image',
                    original_url: imageUrl('hero-preview/blueprint1.webp'),
                },
                {
                    type: 'image',
                    original_url: imageUrl('hero-preview/blueprint2.webp'),
                },
                {
                    type: 'image',
                    original_url: imageUrl('hero-preview/blueprint3.webp'),
                },
            ],
        },
        {
            ...base(marketing, ideas),
            ...sourceLink('https://h1gallery.com/'),
            type: 'web',
            external_id: 'h1gallery.com',
            title: 'H1 Gallery',
            description:
                'A collection of the best marketing headlines on the internet.',
            normalized_url: 'h1gallery.com',
            image_url: imageUrl('hero-preview/h1-gallery.webp'),
        },
        {
            ...base(longevity, research),
            ...sourceLink(
                'https://www.youtube.com/channel/UC2D2CMWXMOVWx7giW1n3LIg',
            ),
            type: 'youtubeChannel',
            external_id: 'UC2D2CMWXMOVWx7giW1n3LIg',
            title: 'Andrew Huberman',
            description:
                'The Huberman Lab podcast is hosted by Andrew Huberman, Ph.D., a neuroscientist and tenured professor in the department of neurobiology of ophthalmology, and by courtesy, psychiatry and behavioral sciences at Stanford School of Medicine.',
            channel_handle: '@hubermanlab',
            media: [
                {
                    type: 'avatar',
                    original_url: imageUrl('hero-preview/huberman-avatar.webp'),
                    asset_id: 'UC2D2CMWXMOVWx7giW1n3LIg',
                },
                {
                    type: 'banner',
                    original_url: imageUrl('hero-preview/huberman-banner.webp'),
                    asset_id: 'UC2D2CMWXMOVWx7giW1n3LIg',
                },
            ],
        },
        {
            ...base(marketing, ideas),
            ...sourceLink('https://productforengineers.substack.com'),
            type: 'substackPublication',
            external_id: 'https://productforengineers.substack.com/feed',
            title: 'build mode',
            author_name: 'PostHog',
            description: 'Tools, tactics, and taste for product builders',
            feed_url: 'https://productforengineers.substack.com/feed',
            site_url: 'https://productforengineers.substack.com',
            source_platform: 'substack',
            avatar_path:
                'images/avatars/substack/44765c84-f36b-525e-809c-1690158b0ee4',
        },
        {
            ...base(ideas, research),
            type: 'linkedin',
            ...sourceLink(
                'https://www.linkedin.com/feed/update/urn:li:share:6981620227109191683/',
            ),
            title: 'Einhorn: “How to make organic cotton tampons more sustainable?”',
            author_name: 'Vyld',
            author_handle: 'vyld',
            text: "Einhorn: “How to make organic cotton tampons more sustainable?”\nVyld: “With seaweed!”\nEinhorn: “OMG”\n\neinhorn products GmbH already eliminated plastic and uses organic cotton in their tampons. 🙌\nVyld's Kelpon, the world’s first tampon made from seaweed, takes sustainability to the next level and replaces the water thirsty cotton with the zero-input-crop seaweed. Regenerative and healthy for body and planet 🌱🌊\n\nSeems like an ugly competition, right? Wrong!\n\nActually Einhorn is almost as excited as we are about the Kelpon! \n\nHow is that possible, are they crazy? \nNo, they are actually extremely smart! \n\nLike Vyld, Einhorn is a steward-ownership company, meaning they have a legally binding commitment to their mission and are not about maximizing shareholder profit. \nSo they can focus on actually making the world a better place. \nThis radically sustainable way of doing business at all levels also enables new ways of collaboration - like Vyldhorn 💫. \n\nAnd this is only the beginning..\n\n#vyldhorn #stewardownership #sustainability #menstruationmatters #oceansavingperiod",
            author_url: 'https://de.linkedin.com/company/vyld',
            published_at: 1664547974626,
            author_follower_count: 3346,
            external_id:
                'linkedIn:https://www.linkedin.com/posts/vyld_vyldhorn-stewardownership-sustainability-activity-6981620228250042368-mlhA',
            author_avatar_url: vyld,
            media: [
                {
                    type: 'image',
                    original_url: imageUrl('hero-preview/vyld-post.jpg'),
                },
            ],
        },
    ]
}

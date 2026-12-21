import type { JSONContent } from '@tiptap/core'
import type { LegacyChatMessageEntity as ChatMessageEntity } from '@app/common/features/ai-chat/storage/types'
import type {
    ContentEntity,
    SelectorEntity,
    YoutubeContentEntity,
} from '@app/common/features/page-interactions/types'

type PromptReferenceKind =
    | 'content_sections'
    | 'image_descriptions'
    | 'transcript_segments'

interface PromptReferenceFixture {
    id: string
    kind: PromptReferenceKind
    text: string
}

export const STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID =
    '4f30fc7a-77fb-4b17-8628-cf60310df458'

const STEVE_JOBS_YOUTUBE_ID = 'fcdff55f-ef24-5898-bda1-4df88a005236'

const transcriptStartTimeOverrides: Record<string, number> = {
    'b28d79f3-0d13-5fbb-8293-f7a25be17cde': 370,
    'b6939ef2-ad5b-5552-a23f-f6cfb9d968fc': 410,
}

export const steveJobsDConferenceLocalhostYoutubeEntity: YoutubeContentEntity =
    {
        id: STEVE_JOBS_YOUTUBE_ID,
        type: 'youtube',
        url: 'https://www.youtube.com/watch?v=boCM-3W6-Sk',
        media: [
            {
                type: 'video',
                audio_url: 'https://www.youtube.com/watch?v=boCM-3W6-Sk',
                original_url: 'https://www.youtube.com/watch?v=boCM-3W6-Sk',
                thumbnail: {
                    type: 'image',
                    description: 'Steve Jobs on stage at All Things Digital',
                    original_url:
                        'https://i.ytimg.com/vi/boCM-3W6-Sk/hqdefault.jpg',
                },
                transcript: {
                    en: [
                        {
                            text: 'Steve Jobs discusses interviews, product vision, and message control with Kara Swisher.',
                            offset: 0,
                            duration: 12,
                        },
                        {
                            text: 'Steve Jobs participated in rare onstage interviews at D: All Things Digital with Kara Swisher and Walt Mossberg.',
                            offset: 12,
                            duration: 12,
                        },
                        {
                            text: 'Jobs was selective about public interviews and used them to sharpen message control.',
                            offset: 24,
                            duration: 12,
                        },
                    ],
                },
            },
        ],
        title: 'Steve Jobs’s Best Interviews',
        description:
            'Steve Jobs participated in rare onstage interviews at D: All Things Digital with Kara Swisher and Walt Mossberg.',
        external_id: 'boCM-3W6-Sk',
        published_at: 1776704595881,
        channel_id: 'UCMDxbhGcsE7EnknxPEzC_Iw',
        channel_title: 'On with Kara Swisher',
        user_id: 'c64e6a9b-8fec-4bdb-ad0a-a3cdc6aa9895',
        created_at: 1776704595881,
        updated_at: 1776704595881,
    }

export const steveJobsDConferenceLocalhostUserMessage: ChatMessageEntity = {
    id: 1,
    content: {
        type: 'doc',
        content: [
            {
                type: 'paragraph',
                content: [
                    {
                        type: 'text',
                        text: 'summarize the first 3min: ',
                    },
                ],
            },
            {
                type: 'memex-reference',
                attrs: {
                    tag_id: null,
                    content_id: STEVE_JOBS_YOUTUBE_ID,
                    chat_message_id: null,
                    search_chunk_context: null,
                },
            },
            {
                type: 'paragraph',
            },
        ],
    },
    llmMessage: {
        role: 'user',
        content: [
            {
                type: 'text',
                text: `summarize the first 3min: 
 {{content:${STEVE_JOBS_YOUTUBE_ID}}}`,
            },
            {
                type: 'text',
                text: 'In the following messages are the references I want you utilise and reference back in your responses:',
            },
        ],
    },
}

export const steveJobsDConferenceLocalhostAssistantContent = `- The hosts explain that getting Steve Jobs to appear on stage required a “dance” (back-and-forth), because he didn’t usually do conferences and would initially resist-though for them he would eventually agree. {{content:c800081d-1aad-5503-aad2-4b5f82bcd7a9}} {{content:8aef5012-ce21-5ce7-855b-d361345b5657}}  
- They describe why Jobs came to the D: All Things Digital conference despite his general stance: he saw the event as one of the few places he’d consider, largely tied to his relationship with Walt Mossberg. {{content:40b0655a-e112-57fd-9b13-cbd4b7032cdd}}  
- They highlight a specific example of the kind of tech/writing connection they discussed: Jobs enjoyed the “Walt widget” demonstration in Mac OS Tiger, where clicking would point to Mossberg’s columns. {{content:f9b12e4c-298f-5fb6-983f-a97a8a6807ed}}  
- The conversation turns to Jobs’s on-stage comments that weren’t always straightforward-he “lied” in certain big areas-and they identify a major “lie” as his stance on phones. {{content:eaae1137-c2a7-53c4-af41-b412772c7a92}}  
- They recount how Jobs denied he’d do a phone despite rumors, and the hosts argue this denial reflected Apple’s historical success being outside the Fortune 500 and the difficulty of getting to end users. {{content:8df6def7-cce4-5de6-8401-9b1554a66b7a}}  
- They explain that the carriers gained leverage over handset makers, shaping what phones manufacturers built-something they contrast with “how you work,” and say that later the iPhone changed those “rules of the game.” {{content:461d95aa-8ac0-52a6-8cd3-e30fa3ac1d42}} {{content:58c755e9-3910-5676-97e2-95c31be1ecbc}}`

export const steveJobsDConferenceLocalhostAssistantMessage: ChatMessageEntity =
    {
        id: 2,
        content: { type: 'doc', content: [] },
        llmMessage: {
            role: 'assistant',
            content: steveJobsDConferenceLocalhostAssistantContent,
        },
    }

export const steveJobsDConferenceLocalhostPromptReferences = [
    {
        id: '09243edb-e93f-555e-8ab5-5114205e356c',
        kind: 'content_sections',
        text: 'Steve Jobs’s Best Interviews',
    },
    {
        id: '21c7b562-f628-55ed-9784-e3b5074122a9',
        kind: 'content_sections',
        text: 'On with Kara Swisher',
    },
    {
        id: '1ba30e8d-9d04-5bcb-98dc-dacf94ef2169',
        kind: 'content_sections',
        text: 'Steve Jobs didn’t do many onstage interviews while he was leading Apple’s comeback.\n\nAn exception was his regular presence at the D: All Things Digital conference, created and produced by Recode co-founders Kara Swisher and Walt Mossberg.\n\nThat’s where Jobs made many of his most memorable public appearances, starting with the first D Conference in 2003 - where he predicted the coming dominance of the smartphone - through his last D interview in 2010. It was also the stage where Jobs and his longtime rival Bill Gates spent an hour in 2007 reminiscing about the early days of computer history.\n\nOn the fifth anniversary of Jobs’s death, we’ve compiled some of his D Conference highlights. \n\nYou can watch the full Steve Jobs D Conference sessions as free video podcast downloads from Apple’s iTunes Store: https://itunes.apple.com/us/podcast/steve-jobs-at-d-all-things/id529997900?mt=2',
    },
    {
        id: 'd573805a-4bba-5c49-931b-ef270c14adfe',
        kind: 'content_sections',
        text: "Steve Jobs made rare onstage interviews during Apple's comeback, primarily at the D: All Things Digital conference created and produced by Recode co-founders Kara Swisher and Walt Mossberg, from the first D Conference in 2003 where he predicted smartphone dominance, through his last in 2010. Key appearances included the 2007 D Conference joint interview with longtime rival Bill Gates reminiscing on early computer history, praising Gates for building the first software company with a successful business model focused on software before industry recognition, and Gates lauding Jobs's phenomenal contributions via Apple's products built for personal use with incredible taste and elegance. Highlights compiled for the fifth anniversary of Jobs's death are available as free video podcast downloads of full Steve Jobs D Conference sessions from Apple's iTunes Store at https://itunes.apple.com/us/podcast/steve-jobs-at-d-all-things/id529997900?mt=2. Transcript excerpts detail Swisher and Mossberg's two-month \"dance\" to convince Jobs, who initially resisted conferences but agreed due to their relationship; Jobs's predictions on cell phones replacing PDAs as pocket devices for information access; demonstrations like the Walt widget in Mac OS Tiger pointing to Mossberg's columns; Jobs's onstage lies, such as denying Apple phone plans citing carrier control over handset makers like Nokia, Motorola, Samsung, LG, and Apple's avoidance of Fortune 500 barriers, followed by iPhone introduction changing game rules; critiques of Microsoft Tablet PC sales with Gates responding \"manana\"; behind-the-scenes on arranging Jobs-Gates interview despite private tensions, Jobs handing Gates ice water from his bottle to break ice after Gates quipped as \"representative from hell\" amid iTunes on Windows popularity jab likening Microsoft to hell; discussions on their \"secret marriage\" misunderstanding; Jobs's energetic 2010 appearance despite frail health, describing his Apple role as hanging around brightest people in the best sandbox building great products like those during his illnesses; reflections on his naughty tweaking personality, Stanford commencement speech emphasizing life's fragility turned up in volume; and Swisher-Mossberg honoring Jobs as fun, top interviewee despite critical coverage and complaints.",
    },
    {
        id: 'b6bf7ff4-71ec-5c3b-9309-33cc7375e8b3',
        kind: 'image_descriptions',
        text: 'Text: Asa Mathat | AllThingsD.com\nDescription: stage discussion panel, red chairs, Steve Jobs portrait, blue background, three seated people, conference event, All Things D logo, spotlights, water bottles, beer cup',
    },
    {
        id: 'c800081d-1aad-5503-aad2-4b5f82bcd7a9',
        kind: 'transcript_segments',
        text: "[Music] the way we got Steve to come on stage we would have to do dance and I would I I think I did them all yeah so first of all thank you for coming thank you for inviting me uh you're not a habitu of these conferences and so we really appreciate you being here I",
    },
    {
        id: '8aef5012-ce21-5ce7-855b-d361345b5657',
        kind: 'transcript_segments',
        text: "would call him cuz he would take my calls he would take the call and he would say I don't do conferences that would be his first thing he would even the fourth time he would say that yeah but for you guys you guys are the only ones I'd consider it for but I don't know I don't want to do it I don't you know and it it would be lik",
    },
    {
        id: '6082ab67-c4f8-5167-8b43-414b6fafbfe4',
        kind: 'transcript_segments',
        text: 'e a two-month dance back and forth in which he always would say yes what about a PDA we believe that for everyone using a for all the universe of people using a PDA uh 90% of them really just want to get the information out we believe the cell phones are going to do that and we saw that several years ago we just see the the curve of cell phones going like this',
    },
    {
        id: '40b0655a-e112-57fd-9b13-cbd4b7032cdd',
        kind: 'transcript_segments',
        text: "you're going to have to have a phone in your pocket so that's going to have to be the device I think he did understand his role in the industry as as the leader as the as the Visionary as the person people looked up to and I think he liked to put forth every year some whatever he was thinking and he enjoyed the place to do that where he didn't where it wasn't fully",
    },
    {
        id: 'f9b12e4c-298f-5fb6-983f-a97a8a6807ed',
        kind: 'transcript_segments',
        text: "controlled by Apple in a sort of a PR event and what the other part is he liked wall Walt and he had a very special relationship and now they can just literally pop this in their bag I've got one right here in my pocket it's not that I'm just happy to see you and uh that's it and we made uh we made one here called the Walt widget which uh just points to your columns and you know just click on",
    },
    {
        id: 'eaae1137-c2a7-53c4-af41-b412772c7a92',
        kind: 'transcript_segments',
        text: "it and goes to the goes to your column right here and it's pretty cool and it just all works together with everything else in Tiger can I license that like back from you he did lie on stage constantly if you if you look back at least I don't know about constantly but on the big big things every year we'd say what did you what are you lying about this year and one of the biggest lies was the phone one",
    },
    {
        id: '8df6def7-cce4-5de6-8401-9b1554a66b7a',
        kind: 'transcript_segments',
        text: "where he told us one year he said he was never we asked him if he was going to do a phone and there were rumors and this and that and he goes the problem with the phone is that you know as you know Apple Apple's great success sto Apple's greatest successes have not been in the Fortune 500 and and part of that is",
    },
    {
        id: '461d95aa-8ac0-52a6-8cd3-e30fa3ac1d42',
        kind: 'transcript_segments',
        text: "because we're not very good going through orices to get to the to the end users right and so thanks for that so the carriers now have have gained the the upper hand in terms of the power of the relationship with the handset manufacturers and they're starting to tell the handset manufacturers what to build and if Nokia a",
    },
    {
        id: '58c755e9-3910-5676-97e2-95c31be1ecbc',
        kind: 'transcript_segments',
        text: "nd Motorola don't listen to them well Samsung and LG will so the handset manufacturers are are really getting these big thick books from the carriers telling them here's what your phone's going to be and that's not the way you work right well it we're not we're not good at that and so the next year when of course they introduced the iPhone we're like how's that climbing through the",
    },
    {
        id: '8e060195-76ec-599b-a625-6e45c77541c7',
        kind: 'transcript_segments',
        text: "orifice going for you he managed he he said he wasn't going to do a phone and said he wasn't going to do a phone he was clearly that was clearly alive you've been here at D you talked about I guess a couple years ago not not really doing a phone and not doing a tablet or the tablets you had you were sort of different of your different different G gave reasons why tablet PC wasn't such a good idea we",
    },
    {
        id: '45849c61-f0e1-521c-bd8e-6cd87b92f5dc',
        kind: 'transcript_segments',
        text: "found a way to change that we were able to change the rules of the game and that's what got us excited about getting into the phone business one of the things that people don't realize about him is how uh sort of naughty he was and how much he liked to tweak people and you know one of them was Bill Gates who he always enjoyed tweaking the tablet PC has",
    },
    {
        id: '8316a238-8e33-5d0d-ad8c-61afce1cbbc3',
        kind: 'transcript_segments',
        text: "been another one for I know you don't like the tablet no it's not that I don't like it it's just it hasn't sold very well right and Bill's answer to that would be Mana it's just starting Manana it'll get there uh why don't you sit here here in those days Kar and I just did all the decisions about speakers just together and we had for a",
    },
    {
        id: '598a943e-66c2-5495-a56f-4f1b55b2fa02',
        kind: 'transcript_segments',
        text: "couple of years thought about doing this but we just assumed they would never do this together because they didn't like each other in a lot of ways and pretty harsh ways if you talk to them privately I took it on um and I started with with jobs because Gates appeared at a lot of different conferences and jobs only appeared at ours and I figured he would say no and h",
    },
    {
        id: '65d0eef5-6df1-5c46-9009-af54d74619ee',
        kind: 'transcript_segments',
        text: "e said do you think Bill really would do this and and I said well I started with you but I think if you'll do it he'll do it it's my guess the first question I kind of was interested in asking is what you think each has contributed to the computer and Technology industry starting with you Steve for Bill well you know Bill",
    },
    {
        id: '88187a13-acde-5f29-9d42-0a94b2f07d47',
        kind: 'transcript_segments',
        text: 'built the first software company in the industry and uh I think he built the first software company before anybody really in our industry knew what a software company was except for these guys and that was huge that was really huge and the business model that they ended up pursuing turned out to be the one that w',
    },
    {
        id: '7e5379f6-aa92-5ee9-ae43-376e925d2edb',
        kind: 'transcript_segments',
        text: "orked really well you know for the industry so I think but the the biggest thing was Bill was really focused on software before almost anybody else had a clue that that it was really the software Bill how about the contribution of Steve and apple well first I want to clarify I'm",
    },
    {
        id: '573c5286-7462-53b4-b364-5f7d72feeefe',
        kind: 'transcript_segments',
        text: "not fake Steve Jobs uh [Laughter] know what Steve's done is quite phenomenal Steve gave a speech once which is one of my favorites where he talked about in a certain sense we build the products that we want to use ourselves uh and you know so he's really pursued that with",
    },
    {
        id: 'ffb74e37-9a6e-50b1-97dd-b6d155f8311f',
        kind: 'transcript_segments',
        text: 'Incredible taste and elegance that has had a a huge impact on the industry part of the deal was they each got another block by themselves and so Walt was interviewing jobs and he was asking about the popularity of iTunes on Windows I said what is it like how does it feel to be a big Windows developer and have one of the',
    },
    {
        id: 'b28d79f3-0d13-5fbb-8293-f7a25be17cde',
        kind: 'transcript_segments',
        text: "most popular things on Windows and jobs is just waiting for it it was like I'm G to hit this one right out of the park and he goes giv a glass of ice water to somebody in [Laughter] Hell okay Microsoft is hell right like it was like so bad and so we get to the room and Gates is already not the most The Green Room and Gates is",
    },
    {
        id: 'a3254368-93c8-5e05-9395-54505c56c879',
        kind: 'transcript_segments',
        text: "literally not the most communicative person in the world you already have time like he's very he just is not that communicative and he comes in and he's silent he's like really like not commuting and he's mad Sullen he's like looking down and we're like oh this is like the greatest historic interview of all time and they're not going to talk to each other we say something that causes all of a sudden Gates looks up",
    },
    {
        id: 'b6939ef2-ad5b-5552-a23f-f6cfb9d968fc',
        kind: 'transcript_segments',
        text: "like some question I remember what it was and he goes well as the representative from hell I can tell you and and everyone's like silent and for some reason job's in his hand hand had a bottle of water with condensation all over it he taken it out of the ice he did and so it was perfect he goes here let me help you and he hands in the water and for",
    },
    {
        id: '0640201c-f84c-5da0-97da-dba36f58a425',
        kind: 'transcript_segments',
        text: "some reason it broke the ice it was really he it was okay they both laughed but what's the greatest misunderstanding between your in your relationship and about each other what would you say would be this idea of cat fight this idea of what which one of the many we've kept our marriage secret for over",
    },
    {
        id: 'd5f0402a-1763-5c5c-abf4-1650496a5bc7',
        kind: 'transcript_segments',
        text: 'decade [Laughter] [Applause] now our favorite one I think was the last one to me the last one because it was so everyone kind of knew like perhaps it would be his last one and and yet again like Wald said he had so much energy he was literally the most he was the most sickly looking',
    },
    {
        id: '471e7985-2c25-5c44-8a9a-888fd5e97351',
        kind: 'transcript_segments',
        text: "speaker we've ever had and he was the most energetic it was really quite a thing and you know I don't think he was like weepy or sentimental or anything else he started talking about Apple TV essentially doing TV like and but you knew he didn't have much time but he still was thinking of new things I'm just curious It's I'm just sitting here listening to you what do you do all day what is your what is I was",
    },
    {
        id: 'e9d16a7d-0c49-5def-bbce-1550fb44a123',
        kind: 'transcript_segments',
        text: "just as I was sitting here I was like I wonder what he does most people think not enough no I think he probably do more than most people but what is your day like exp I would be curious what do you how you go into the office what what is your role at Apple at this moment I have one of the best jobs in the world I'm incredibly lucky and uh I thank all of",
    },
    {
        id: 'ed18f1ff-dfa3-5290-80ce-7cf37ebe8a83',
        kind: 'transcript_segments',
        text: "our customers and employees for letting me do what I do I get to come into work every morning and hang by the way I do speed and I get to hang around some of the most wonderful brightest committed people I've ever met in my life and together we get to play in the best sandbox",
    },
    {
        id: 'c926355d-28a7-5278-a6c8-931a7bc81c68',
        kind: 'transcript_segments',
        text: "I've ever seen and try to build great products for people most of the most creative stuff he did is when he was sick like if you think about it all the great products came out during his two illnesses essentially a fun guy to interview probably the best interviews don't you think yeah I don't think anyone would regret I think it actually was quite a I mean we we covered",
    },
    {
        id: '85e71597-13c6-5491-94c5-6ff140848472',
        kind: 'transcript_segments',
        text: "him hard I didn't I he would call and complain about my reviews he would call and complain about some of our coverage so it isn't like we were an Apple fan site but I have to say we were a fan of interviewing him on stage we felt pretty pretty uh blessed and honored that he came and did it there'll be",
    },
    {
        id: 'afa5b59d-2fa3-5396-b5b7-fc00381d8110',
        kind: 'transcript_segments',
        text: "no one like him me really a few years ago you gave a commemoration speech at Stanford to The Graduate in class now a few years later in a a couple years wiser would you add anything else to that speech that you gave a couple years ago that's a good question oh I have no idea I",
    },
    {
        id: '5f4acd07-65cb-5c6d-a7bf-7a13659ef124',
        kind: 'transcript_segments',
        text: 'I have no idea probably I would just turn up the volume on it because uh the last few years have reminded me that life is fragile so',
    },
] as const satisfies readonly PromptReferenceFixture[]

function getTranscriptStartTime(
    referenceId: string,
    transcriptIndex: number,
): number {
    const overridden = transcriptStartTimeOverrides[referenceId]
    if (overridden != null) {
        return overridden
    }
    return transcriptIndex * 20
}

function buildPromptReferenceSelector(
    reference: PromptReferenceFixture,
    index: number,
): SelectorEntity {
    if (reference.kind === 'transcript_segments') {
        const transcriptIndex = steveJobsDConferenceLocalhostPromptReferences
            .filter((entry) => entry.kind === 'transcript_segments')
            .findIndex((entry) => entry.id === reference.id)

        return {
            id: reference.id,
            type: 'selector',
            selector_type: 'transcript_chunk',
            target_id: STEVE_JOBS_YOUTUBE_ID,
            start_time: getTranscriptStartTime(reference.id, transcriptIndex),
            text: reference.text,
            index,
            external_id: 'boCM-3W6-Sk',
            created_at: 1776704373360 + index,
            updated_at: 1776704373360 + index,
        }
    }

    if (reference.kind === 'image_descriptions') {
        return {
            id: reference.id,
            type: 'selector',
            selector_type: 'image_description',
            target_id: STEVE_JOBS_YOUTUBE_ID,
            quote: reference.text,
            index,
            external_id: 'boCM-3W6-Sk',
            created_at: 1776704373360 + index,
            updated_at: 1776704373360 + index,
        }
    }

    return {
        id: reference.id,
        type: 'selector',
        selector_type:
            reference.id === '09243edb-e93f-555e-8ab5-5114205e356c'
                ? 'title'
                : 'summary',
        target_id: STEVE_JOBS_YOUTUBE_ID,
        quote: reference.text,
        index,
        external_id: 'boCM-3W6-Sk',
        created_at: 1776704373360 + index,
        updated_at: 1776704373360 + index,
    }
}

function buildAssistantInlineContent(line: string): JSONContent[] {
    const normalizedLine = line.replace(/^- /, '').trimEnd()
    const content: JSONContent[] = []
    const tokenPattern = /\{\{content:([^}]+)\}\}/g
    let lastIndex = 0

    for (const match of normalizedLine.matchAll(tokenPattern)) {
        const matchIndex = match.index ?? 0
        const text = normalizedLine.slice(lastIndex, matchIndex)
        if (text.length > 0) {
            content.push({ type: 'text', text })
        }
        content.push({
            type: 'memex-reference',
            attrs: {
                content_id: match[1],
            },
        })
        lastIndex = matchIndex + match[0].length
    }

    const trailingText = normalizedLine.slice(lastIndex)
    if (trailingText.length > 0) {
        content.push({ type: 'text', text: trailingText })
    }

    return content
}

function buildAssistantEditorContent(): JSONContent {
    const bulletLines = steveJobsDConferenceLocalhostAssistantContent
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)

    return {
        type: 'doc',
        content: [
            {
                type: 'bulletList',
                content: bulletLines.map((line) => ({
                    type: 'listItem',
                    content: [
                        {
                            type: 'paragraph',
                            content: buildAssistantInlineContent(line),
                        },
                    ],
                })),
            },
        ],
    }
}

export function buildSteveJobsDConferenceLocalhostCopyScenario(): {
    contentEntities: Record<string, ContentEntity>
    referenceMap: Record<string, number>
    assistantEditorContent: JSONContent
    userMessage: ChatMessageEntity
    assistantMessage: ChatMessageEntity
    manualAdjacentTranscriptReferenceIds: [string, string]
} {
    const selectorEntities = steveJobsDConferenceLocalhostPromptReferences.map(
        buildPromptReferenceSelector,
    )

    const contentEntities: Record<string, ContentEntity> = {
        [STEVE_JOBS_YOUTUBE_ID]: steveJobsDConferenceLocalhostYoutubeEntity,
    }
    for (const selectorEntity of selectorEntities) {
        contentEntities[selectorEntity.id] = selectorEntity
    }

    const orderedReferenceIds = [
        STEVE_JOBS_YOUTUBE_ID,
        ...steveJobsDConferenceLocalhostPromptReferences.map(
            (reference) => reference.id,
        ),
    ]
    const referenceMap = Object.fromEntries(
        orderedReferenceIds.map((referenceId, index) => [
            referenceId,
            index + 1,
        ]),
    )

    return {
        contentEntities,
        referenceMap,
        assistantEditorContent: buildAssistantEditorContent(),
        userMessage: steveJobsDConferenceLocalhostUserMessage,
        assistantMessage: steveJobsDConferenceLocalhostAssistantMessage,
        manualAdjacentTranscriptReferenceIds: [
            'b28d79f3-0d13-5fbb-8293-f7a25be17cde',
            'b6939ef2-ad5b-5552-a23f-f6cfb9d968fc',
        ],
    }
}

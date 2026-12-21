import type { ContentEntity } from '@app/common/features/page-interactions/types'
import {
    CommentIcon,
    FileTextIcon,
    GlobeIcon,
    ImageIcon,
} from '@/features/icons'
import type { IconSource } from '@/features/icons/types'
import triggerAvatar from '@/files/images/hero-preview/trigger.jpg'

type ExampleGroup = {
    label: string
    icon: IconSource
    types: ContentEntity['type'][]
}

export const exampleGroups: ExampleGroup[] = [
    { label: 'Web', icon: GlobeIcon, types: ['web'] },
    { label: 'PDFs', icon: FileTextIcon, types: ['pdf'] },
    { label: 'Images', icon: ImageIcon, types: ['image'] },
    { label: 'Notes', icon: CommentIcon, types: ['annotation'] },
    {
        label: 'YouTube',
        icon: 'youtubeLogo',
        types: ['youtube', 'youtubeChannel'],
    },
    { label: 'Twitter', icon: 'xLogo', types: ['twitter', 'twitterProfile'] },
    {
        label: 'Substack',
        icon: 'substackLogo',
        types: ['substack'],
    },
    {
        label: 'LinkedIn',
        icon: 'linkedin',
        types: ['linkedin', 'linkedinProfile', 'linkedinCompany'],
    },
    { label: 'Reddit', icon: 'reddit', types: ['reddit', 'subreddit'] },
    {
        label: 'Instagram',
        icon: 'instagramLogo',
        types: ['instagram', 'instagramProfile'],
    },
    { label: 'TikTok', icon: 'tiktokLogo', types: ['tiktok'] },
    { label: 'Facebook', icon: 'facebook', types: ['facebook'] },
    { label: 'Rumble', icon: 'rumbleLogo', types: ['rumble', 'rumbleChannel'] },
]

const additionalExamples: ContentEntity[] = [
    {
        id: 'triggernometry',
        type: 'rumbleChannel',
        title: 'Triggernometry',
        description:
            'Comedians Konstantin Kisin and Francis Foster interview economists, scientists and political figures about controversial issues.',
        url: 'https://rumble.com/c/Trigernometryshow',
        channel_path: 'c/Trigernometryshow',
        media: [{ type: 'avatar', original_url: triggerAvatar }],
        created_at: 0,
        updated_at: 0,
    },
]

export function getExampleEntities(cache: Record<string, ContentEntity>) {
    const entities = [...Object.values(cache), ...additionalExamples]
    const cards = exampleGroups.flatMap(({ label, types }) =>
        types.flatMap((type) => {
            const entity = entities.find((item) => {
                if (item.type !== type) return false
                if (item.type === 'youtube')
                    return item.channel_title !== 'Decouple Media'
                if (item.type === 'web')
                    return item.title.startsWith('What are Small Modular')
                if (item.type === 'annotation')
                    return item.text?.startsWith('Who would')
                return true
            })
            if (!entity) return []
            return [
                {
                    label,
                    entity: {
                        ...entity,
                        unsaved: true,
                        ...(type === 'pdf' && {
                            abstract:
                                'How 25 AI agents use memory to plan their days in a virtual town.',
                        }),
                    },
                    showTags: type === 'web' || type === 'substack',
                },
            ]
        }),
    )
    // Repeat only the leading cards that can enter the viewport at the loop boundary.
    return { cards, tail: cards.slice(0, 5) }
}

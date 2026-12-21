import { Badge } from '@/features/core/ui/coss/badge'
import { Button } from '@/features/core/ui/coss/button'
import { Group } from '@/features/core/ui/coss/group'
import { Fragment } from 'react'
import type React from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    Menu,
    MenuCheckboxItem,
    MenuPopup,
    MenuTrigger,
} from '@/features/core/ui/components/responsive-menu'
import { Toggle } from '@/features/core/ui/coss/toggle'
import { SourceIcon } from '@/features/icons/source-icon'
import type { IconSource } from '@/features/icons/types'
import type { PersistedContentEntityType } from '@app/common/features/page-interactions/content-entity-types'
import type { ContentType } from '@app/common/features/page-interactions/types'
import { SEARCH_FILTER_CONTENT_TYPES } from '@app/common/features/search/types'
import {
    BookOpenIcon,
    ChevronDownIcon,
    CommentIcon,
    FileTextIcon,
    GlobeIcon,
    HighlighterIcon,
    ImageIcon,
    MessagesSquareIcon,
    PlayIcon,
} from '@/features/icons'

export type SupportedContentPill = {
    id: string
    label: string
    icon?: IconSource
    isDisabled?: boolean
    useOriginalImage?: boolean
}

export const SUPPORTED_CONTENT_PILLS: ReadonlyArray<SupportedContentPill> = [
    { id: 'websites', label: 'Websites', icon: GlobeIcon },
    { id: 'web-highlights', label: 'Highlights', icon: HighlighterIcon },
    { id: 'pdfs', label: 'PDFs', icon: 'adobePDF', useOriginalImage: true },
    {
        id: 'youtube-videos',
        label: 'Videos',
        icon: 'youtubeLogo',
        useOriginalImage: true,
    },
    {
        id: 'youtube-notes',
        label: 'Notes',
        icon: 'youtubeLogo',
        useOriginalImage: true,
    },
    {
        id: 'youtube-channels',
        label: 'Channels',
        icon: 'youtubeLogo',
        useOriginalImage: true,
    },
    {
        id: 'x-profiles',
        label: 'Profiles',
        icon: 'xLogo',
        useOriginalImage: true,
    },
    {
        id: 'x-posts-videos-images',
        label: 'Posts/videos/images',
        icon: 'xLogo',
        useOriginalImage: true,
    },
    {
        id: 'reddit-posts',
        label: 'Posts',
        icon: 'reddit',
        useOriginalImage: true,
    },
    {
        id: 'subreddits',
        label: 'Subreddits',
        icon: 'reddit',
        useOriginalImage: true,
    },
    {
        id: 'facebook-posts',
        label: 'Posts',
        icon: 'facebook',
        useOriginalImage: true,
    },
    {
        id: 'tiktok-videos',
        label: 'Videos',
        icon: 'tiktokLogo',
        useOriginalImage: true,
    },
    { id: 'images', label: 'Images', icon: ImageIcon },
    {
        id: 'ebooks',
        label: 'Ebooks',
        icon: BookOpenIcon,
        isDisabled: true,
        useOriginalImage: true,
    },
    {
        id: 'audiobooks',
        label: 'Audiobooks',
        icon: BookOpenIcon,
        isDisabled: true,
        useOriginalImage: true,
    },
    {
        id: 'kindle',
        label: 'Kindle',
        icon: 'kindle',
        isDisabled: true,
        useOriginalImage: true,
    },
    {
        id: 'linkedin',
        label: 'LinkedIn',
        icon: 'linkedin',
        useOriginalImage: true,
    },
    {
        id: 'instagram',
        label: 'Instagram',
        icon: 'instagramLogo',
        useOriginalImage: true,
    },
] as const

export const SupportedContentPills: React.FC<{
    className?: string
    'aria-label'?: string
}> = ({ className, 'aria-label': ariaLabel = 'Supported content types' }) => (
    <div
        className={cn('flex flex-wrap gap-2', className)}
        aria-label={ariaLabel}
    >
        {SUPPORTED_CONTENT_PILLS.map((pill) => (
            <StaticContentTypePill
                key={pill.id}
                icon={pill.icon}
                label={pill.label}
                originalImage={pill.useOriginalImage === true}
                aria-disabled={pill.isDisabled === true || undefined}
                draggable={false}
            />
        ))}
    </div>
)

export type ContentTypePillConfig = {
    label: React.ReactNode
    icon?: IconSource
    originalImage?: boolean
}

export const CONTENT_TYPE_FILTER_PILL_OPTIONS: ReadonlyArray<{
    type: ContentType
    label: string
    icon: IconSource
    originalImage?: boolean
}> = [
    { type: 'web', label: 'Web', icon: GlobeIcon },
    {
        type: 'substack',
        label: 'Substack',
        icon: 'substackLogo',
        originalImage: true,
    },
    { type: 'pdf', label: 'PDFs', icon: FileTextIcon },
    {
        type: 'twitter',
        label: 'Post',
        icon: 'xLogo',
    },
    {
        type: 'twitterProfile',
        label: 'Profile',
        icon: 'xLogo',
    },
    {
        type: 'instagram',
        label: 'Instagram',
        icon: 'instagramLogo',
        originalImage: true,
    },
    {
        type: 'instagramProfile',
        label: 'Profile',
        icon: 'instagramLogo',
        originalImage: true,
    },
    {
        type: 'linkedin',
        label: 'LinkedIn',
        icon: 'linkedin',
        originalImage: true,
    },
    {
        type: 'linkedinProfile',
        label: 'Profile',
        icon: 'linkedin',
        originalImage: true,
    },
    {
        type: 'linkedinCompany',
        label: 'Company',
        icon: 'linkedin',
        originalImage: true,
    },
    {
        type: 'reddit',
        label: 'Reddit',
        icon: 'reddit',
        originalImage: true,
    },
    {
        type: 'youtube',
        label: 'Video',
        icon: 'youtubeLogo',
        originalImage: true,
    },
    {
        type: 'youtubeShorts',
        label: 'Shorts',
        icon: 'youtubeLogo',
        originalImage: true,
    },
    {
        type: 'youtubeChannel',
        label: 'Channel',
        icon: 'youtubeLogo',
        originalImage: true,
    },
    { type: 'book', label: 'Books', icon: BookOpenIcon, originalImage: true },
    {
        type: 'tiktok',
        label: 'TikTok',
        icon: 'tiktokLogo',
        originalImage: true,
    },
    { type: 'rumble', label: 'Rumble', icon: PlayIcon },
    { type: 'rumbleChannel', label: 'Channel', icon: PlayIcon },
    { type: 'image', label: 'Images', icon: ImageIcon },
    { type: 'annotation', label: 'Notes', icon: CommentIcon },
    { type: 'chatThread', label: 'Chats', icon: MessagesSquareIcon },
]

const contentTypeFilterOptionTypes = CONTENT_TYPE_FILTER_PILL_OPTIONS.map(
    ({ type }) => type,
)

if (
    contentTypeFilterOptionTypes.length !==
        SEARCH_FILTER_CONTENT_TYPES.length ||
    contentTypeFilterOptionTypes.some(
        (type, index) => type !== SEARCH_FILTER_CONTENT_TYPES[index],
    )
) {
    throw new Error(
        'CONTENT_TYPE_FILTER_PILL_OPTIONS must stay aligned with SEARCH_FILTER_CONTENT_TYPES',
    )
}

export const MultiSelectContentTypePills: React.FC<{
    selectedContentTypes: readonly PersistedContentEntityType[]
    excludedContentTypes?: readonly PersistedContentEntityType[]
    onToggleContentType: (type: ContentType) => void | Promise<void>
    disabled?: boolean
    allowedContentTypes?: readonly PersistedContentEntityType[]
    columnCount?: 2 | 3
    className?: string
    /** Interaction filters for X posts and a pressed pill for each selected refinement. */
    xPostRefinements?: {
        options: ReadonlyArray<{ id: string; label: string; selected: boolean }>
        onToggle: (id: string) => void | Promise<void>
    }
}> = ({
    selectedContentTypes,
    excludedContentTypes = [],
    onToggleContentType,
    disabled,
    allowedContentTypes,
    columnCount = 3,
    className,
    xPostRefinements,
}) => {
    return (
        <div
            className={cn(
                'grid gap-2',
                columnCount === 2 ? 'grid-cols-2' : 'grid-cols-3',
                className,
            )}
        >
            {CONTENT_TYPE_FILTER_PILL_OPTIONS.map(
                ({ type, label, icon, originalImage }) => {
                    const isSelected = selectedContentTypes.includes(type)
                    const isExcluded = excludedContentTypes.includes(type)
                    const refinements =
                        type === 'twitter' && xPostRefinements?.options.length
                            ? xPostRefinements
                            : undefined

                    const isDisabled =
                        disabled ||
                        (allowedContentTypes?.length
                            ? !allowedContentTypes.includes(type)
                            : false)

                    const toggle = (
                        <Toggle
                            key={type}
                            variant="outline"
                            pressed={isSelected}
                            disabled={isDisabled}
                            onPressedChange={() => onToggleContentType(type)}
                            aria-label={
                                isSelected
                                    ? `Include ${label}`
                                    : isExcluded
                                      ? `Exclude ${label}`
                                      : label
                            }
                            className={cn(
                                'bg-transparent dark:bg-transparent',
                                isExcluded && 'opacity-48 grayscale',
                                refinements && 'min-w-0 flex-1',
                            )}
                        >
                            <SourceIcon
                                icon={icon}
                                size={16}
                                className="-mx-0.5 size-4"
                                originalImage={originalImage}
                            />
                            {label}
                        </Toggle>
                    )

                    if (!refinements) return toggle

                    return (
                        <Fragment key={type}>
                            <Group className="min-w-0 w-full">
                                {toggle}
                                <Menu>
                                    <MenuTrigger
                                        aria-label="Refine X posts"
                                        disabled={isDisabled}
                                        render={
                                            <Button
                                                variant="outline"
                                                size="icon"
                                            />
                                        }
                                    >
                                        <ChevronDownIcon />
                                    </MenuTrigger>
                                    <MenuPopup
                                        align="end"
                                        aria-label="Refine X posts"
                                    >
                                        {refinements.options.map((option) => (
                                            <MenuCheckboxItem
                                                key={option.id}
                                                checked={option.selected}
                                                closeOnClick={false}
                                                onCheckedChange={() =>
                                                    refinements.onToggle(
                                                        option.id,
                                                    )
                                                }
                                            >
                                                {option.label}
                                            </MenuCheckboxItem>
                                        ))}
                                    </MenuPopup>
                                </Menu>
                            </Group>
                            {refinements.options
                                .filter((option) => option.selected)
                                .map((option) => (
                                    <Toggle
                                        key={option.id}
                                        variant="outline"
                                        pressed
                                        disabled={isDisabled}
                                        onPressedChange={() =>
                                            refinements.onToggle(option.id)
                                        }
                                        aria-label={`Remove ${option.label}`}
                                        className="bg-transparent dark:bg-transparent"
                                    >
                                        <SourceIcon
                                            icon={icon}
                                            size={16}
                                            className="-mx-0.5 size-4"
                                            originalImage={originalImage}
                                        />
                                        {option.label}
                                    </Toggle>
                                ))}
                        </Fragment>
                    )
                },
            )}
        </div>
    )
}

export const StaticContentTypePill: React.FC<
    ContentTypePillConfig & React.HTMLAttributes<HTMLSpanElement>
> = ({ label, icon, originalImage, ...props }) => (
    <Badge {...props}>
        {icon ? (
            <span>
                <SourceIcon icon={icon} originalImage={originalImage} />
            </span>
        ) : null}
        <span>{label}</span>
    </Badge>
)

const SUPPORTED_CONTENT_PLATFORM_NAMES = new Map<IconSource, string>([
    ['adobePDF', 'PDFs'],
    ['youtubeLogo', 'YouTube'],
    ['xLogo', 'X'],
    ['reddit', 'Reddit'],
    ['facebook', 'Facebook'],
    ['tiktokLogo', 'TikTok'],
    [ImageIcon, 'Images'],
    ['linkedin', 'LinkedIn'],
    ['instagramLogo', 'Instagram'],
])
/** The platforms shown, in order; each icon maps to the first supported content type that uses it. */
const SUPPORTED_CONTENT_PLATFORM_ORDER: IconSource[] = [
    'youtubeLogo',
    'xLogo',
    'adobePDF',
    'linkedin',
    'instagramLogo',
    'tiktokLogo',
    'reddit',
    'facebook',
    ImageIcon,
]
const SUPPORTED_CONTENT_PLATFORMS = SUPPORTED_CONTENT_PLATFORM_ORDER.flatMap(
    (icon) => SUPPORTED_CONTENT_PILLS.find((pill) => pill.icon === icon) ?? [],
)
/** The platforms Memex saves from, as inert icon-only secondary buttons, one per platform. */
export const SupportedContentIcons: React.FC<{ className?: string }> = ({
    className,
}) => (
    <div
        role={'list'}
        aria-label={'Supported content types'}
        className={cn('flex flex-wrap gap-1.5', className)}
    >
        {SUPPORTED_CONTENT_PLATFORMS.map((pill) => {
            const name =
                SUPPORTED_CONTENT_PLATFORM_NAMES.get(pill.icon!) ?? pill.label
            return (
                <Button
                    key={pill.id}
                    render={<span role={'listitem'} />}
                    variant={'secondary'}
                    size={'icon-sm'}
                    aria-label={name}
                    title={name}
                    className={cn(
                        'cursor-default',
                        pill.isDisabled === true && 'opacity-64',
                    )}
                >
                    <SourceIcon
                        icon={pill.icon!}
                        size={16}
                        originalImage={pill.useOriginalImage === true}
                    />
                </Button>
            )
        })}
    </div>
)

import type React from 'react'
import type { ReactNode } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    CircleDashedIcon,
    CommentIcon,
    FileTextIcon,
    HashIcon,
    ImageIcon,
    LayoutListIcon,
    LibraryIcon,
    MessageCircleIcon,
    MessageSquareIcon,
    PenToolIcon,
    PlayIcon,
    QuoteIcon,
    ScrollTextIcon,
    UserIcon,
} from '@/features/icons'

export type MemexReferenceChipKind =
    | 'page'
    | 'twitter'
    | 'youtube'
    | 'youtube-segment'
    | 'image'
    | 'drawing'
    | 'highlight'
    | 'note'
    | 'tag'
    | 'user'
    | 'chat-message'
    | 'view'
    | 'everything-memex'

/** `missing`: the referenced content was deleted or cannot be found. */
export type MemexReferenceChipState = 'resolved' | 'loading' | 'missing'

export interface MemexReferenceChipViewProps {
    /** Stable id of the referenced item, used as the token id. */
    id: string
    kind: MemexReferenceChipKind
    label: string
    state?: MemexReferenceChipState
    /** Replaces the kind icon, for example a favicon or an avatar. */
    icon?: ReactNode
    /** Citation number shown in place of the icon, on the label's baseline. */
    counter?: number
    tooltip?: string
    accessibleLabel?: string
    onActivate?: (event: React.MouseEvent<HTMLElement>) => void
    ref?: React.Ref<HTMLSpanElement>
}

const KIND_ICONS: Record<MemexReferenceChipKind, ReactNode> = {
    page: <FileTextIcon className="size-3.5 shrink-0" />,
    twitter: <MessageCircleIcon className="size-3.5 shrink-0" />,
    youtube: <PlayIcon className="size-3.5 shrink-0" />,
    'youtube-segment': <ScrollTextIcon className="size-3.5 shrink-0" />,
    image: <ImageIcon className="size-3.5 shrink-0" />,
    drawing: <PenToolIcon className="size-3.5 shrink-0" />,
    highlight: <QuoteIcon className="size-3.5 shrink-0" />,
    note: <CommentIcon className="size-3.5 shrink-0" />,
    tag: <HashIcon className="size-3.5 shrink-0" />,
    user: <UserIcon className="size-3.5 shrink-0" />,
    'chat-message': <MessageSquareIcon className="size-3.5 shrink-0" />,
    view: <LayoutListIcon className="size-3.5 shrink-0" />,
    'everything-memex': <LibraryIcon className="size-3.5 shrink-0" />,
}

const KIND_NAMES: Record<MemexReferenceChipKind, string> = {
    page: 'page',
    twitter: 'post',
    youtube: 'video',
    'youtube-segment': 'video segment',
    image: 'image',
    drawing: 'drawing',
    highlight: 'highlight',
    note: 'note',
    tag: 'tag',
    user: 'person',
    'chat-message': 'chat message',
    view: 'view',
    'everything-memex': 'Memex',
}

const KIND_ACCENTS: Record<MemexReferenceChipKind, string> = {
    page: 'text-info-foreground',
    twitter: 'text-info-foreground',
    youtube: 'text-warning-foreground',
    'youtube-segment': 'text-warning-foreground',
    image: 'text-info-foreground',
    drawing: 'text-warning-foreground',
    highlight: 'text-info-foreground',
    note: 'text-primary',
    tag: 'text-info-foreground',
    user: 'text-info-foreground',
    'chat-message': 'text-success-foreground',
    view: 'text-success-foreground',
    'everything-memex': 'text-primary',
}

/** Maps a resolved Memex `referenceType` to its chip kind. */
export function getMemexReferenceChipKind(
    referenceType: string | null | undefined,
    contentId?: string | null,
): MemexReferenceChipKind {
    if (contentId === 'everythingMemex') return 'everything-memex'
    switch (referenceType) {
        case 'twitter':
            return 'twitter'
        case 'youtube':
        case 'youtubeShorts':
            return 'youtube'
        case 'video_transcript':
        case 'transcript-segment':
        case 'youtube-segment':
        case 'youtube-range-selector':
            return 'youtube-segment'
        case 'youtube-screenshot':
        case 'image':
            return 'image'
        case 'drawing':
            return 'drawing'
        case 'text-selector':
        case 'page-segment':
            return 'highlight'
        case 'annotation':
            return 'note'
        case 'tag':
            return 'tag'
        case 'user':
            return 'user'
        case 'chat-message':
        case 'chat-thread':
            return 'chat-message'
        case 'view':
            return 'view'
        default:
            return 'page'
    }
}

/** Enter and Space activate the chip like a button, through its click. */
function activateChipFromKeyboard(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.click()
}

export function MemexReferenceChipView(props: MemexReferenceChipViewProps) {
    // Destructured so the compiler does not type `props` as a ref.
    const { ref: chipRef } = props
    const state = props.state ?? 'resolved'
    const kindName = KIND_NAMES[props.kind]
    const trimmedLabel = props.label.replace(/\s+/g, ' ').trim()
    const label =
        state === 'missing'
            ? trimmedLabel.length > 0
                ? `${trimmedLabel} (deleted)`
                : `Deleted ${kindName}`
            : trimmedLabel.length > 0
              ? trimmedLabel
              : kindName
    const icon =
        state === 'missing' ? (
            <CircleDashedIcon className="size-3.5 shrink-0" />
        ) : state === 'loading' ? (
            <Spinner className="size-3.5 shrink-0" />
        ) : props.counter != null ? (
            props.counter
        ) : (
            (props.icon ?? KIND_ICONS[props.kind])
        )
    const isCounterIcon = state === 'resolved' && props.counter != null
    const onActivate = state === 'missing' ? undefined : props.onActivate
    const chip = (
        <span
            ref={chipRef}
            className={cn(
                'group/context-chip inline-flex min-w-0 max-w-full items-center gap-0.5 rounded-sm align-baseline font-medium leading-normal focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current',
                state === 'loading'
                    ? 'text-current'
                    : state === 'missing'
                      ? 'text-destructive-foreground'
                      : KIND_ACCENTS[props.kind],
                props.kind === 'youtube-segment' && 'me-2 last:me-0',
                onActivate ? 'cursor-pointer' : 'cursor-default',
            )}
            contentEditable={false}
            data-slot="context-chip"
            data-kind={props.kind}
            data-type="mention"
            data-content-id={props.id}
            data-memex-reference-chip=""
            data-state={state}
            data-context-unresolved={state === 'loading' ? 'true' : undefined}
            aria-busy={state === 'loading' ? true : undefined}
            aria-disabled={state === 'missing' ? true : undefined}
            {...(onActivate
                ? {
                      role: 'button',
                      tabIndex: 0,
                      'aria-label':
                          props.accessibleLabel ?? `Open ${kindName}: ${label}`,
                      onClick: onActivate,
                      onKeyDown: activateChipFromKeyboard,
                  }
                : {
                      'aria-label': props.accessibleLabel ?? label,
                  })}
        >
            <span
                aria-hidden="true"
                className={cn(
                    'inline-flex shrink-0 items-center self-center *:size-3.5 *:shrink-0 *:object-contain',
                    isCounterIcon && 'self-baseline tabular-nums',
                )}
            >
                {icon}
            </span>
            <span
                data-slot="context-chip-label"
                className={cn(
                    'block min-w-0 max-w-56 self-baseline overflow-x-clip text-ellipsis whitespace-nowrap underline decoration-transparent decoration-1 underline-offset-2 transition-colors motion-reduce:transition-none',
                    onActivate && 'group-hover/context-chip:decoration-current',
                )}
                dir="auto"
            >
                {label}
            </span>
        </span>
    )
    return (
        <LazyTooltip
            render={chip}
            content={
                // Body-sized text with room around it, like the chat text it quotes.
                <div className="px-1 py-1.5 text-base">
                    {props.tooltip ?? label}
                </div>
            }
            side="top"
            multiline
        />
    )
}

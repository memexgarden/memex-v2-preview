import { forwardRef, type ComponentProps } from 'react'
import {
    EmojiPicker as Frimousse,
    type EmojiPickerRootProps,
    type EmojiPickerListCategoryHeaderProps,
    type EmojiPickerListEmojiProps,
} from 'frimousse'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Input } from '@/features/core/ui/coss/input'
import { Button } from '@/features/core/ui/coss/button'
import { Skeleton } from '@/features/core/ui/coss/skeleton'

/** Columns per row; the loading grid uses the same count. */
export const EMOJI_PICKER_COLUMNS = 8

export type EmojiPickerProps = EmojiPickerRootProps
export const EmojiPicker = forwardRef<HTMLDivElement, EmojiPickerProps>(
    function EmojiPicker(
        {
            onEmojiSelect,
            locale,
            skinTone,
            columns = EMOJI_PICKER_COLUMNS,
            emojiVersion,
            emojibaseUrl,
            sticky,
            children,
            ...props
        },
        ref,
    ) {
        return (
            <div ref={ref} {...props}>
                <Frimousse.Root
                    onEmojiSelect={onEmojiSelect}
                    locale={locale}
                    skinTone={skinTone}
                    columns={columns}
                    emojiVersion={emojiVersion}
                    emojibaseUrl={emojibaseUrl}
                    sticky={sticky}
                >
                    {children ?? (
                        <>
                            <EmojiPickerHeader className="p-2">
                                <EmojiPickerSearch
                                    aria-label="Search emoji"
                                    placeholder="Search emoji"
                                />
                                <EmojiPickerSkinTone aria-label="Change skin tone" />
                            </EmojiPickerHeader>
                            <EmojiPickerViewport className="h-72">
                                <EmojiPickerLoading />
                                <EmojiPickerEmpty>
                                    No emoji found.
                                </EmojiPickerEmpty>
                                <EmojiPickerList />
                            </EmojiPickerViewport>
                        </>
                    )}
                </Frimousse.Root>
            </div>
        )
    },
)
export function EmojiPickerHeader(props: ComponentProps<'div'>) {
    return (
        <div
            {...props}
            className={cn('flex items-center gap-2 pb-1', props.className)}
        />
    )
}
export function EmojiPickerSearch(
    props: ComponentProps<typeof Frimousse.Search>,
) {
    return <Input render={<Frimousse.Search {...props} />} />
}
export const EmojiPickerSkinTone = Frimousse.SkinToneSelector
export function EmojiPickerViewport(
    props: ComponentProps<typeof Frimousse.Viewport>,
) {
    return (
        <div className="relative">
            <Frimousse.Viewport
                {...props}
                className={cn(
                    'relative overflow-x-hidden overflow-y-auto',
                    props.className,
                )}
            />
            <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-linear-to-t from-popover to-transparent"
            />
        </div>
    )
}

export function EmojiPickerLoading(
    props: ComponentProps<typeof Frimousse.Loading>,
) {
    return (
        <Frimousse.Loading
            {...props}
            className={cn('grid grid-cols-8 gap-1 p-2', props.className)}
        >
            {Array.from({ length: EMOJI_PICKER_COLUMNS * 6 }, (_, index) => (
                <Skeleton key={index} className="aspect-square w-full" />
            ))}
        </Frimousse.Loading>
    )
}
export const EmojiPickerEmpty = Frimousse.Empty
export function EmojiPickerRow(props: ComponentProps<'div'>) {
    return <div {...props} className={cn('flex gap-1 px-2', props.className)} />
}
export function EmojiPickerCategoryHeader({
    category,
    ...props
}: EmojiPickerListCategoryHeaderProps) {
    return (
        <div
            {...props}
            className={cn(
                'bg-linear-to-b from-popover from-60% to-transparent px-2 pt-2 pb-4 text-sm font-medium text-muted-foreground',
                props.className,
            )}
        >
            {category.label}
        </div>
    )
}
export function EmojiPickerEmoji({
    emoji,
    ...props
}: EmojiPickerListEmojiProps) {
    return (
        <Button
            {...props}
            variant="ghost"
            size="icon"
            type="button"
            className={cn(
                'aspect-square size-auto min-w-0 flex-1 sm:size-auto',
                props.className,
            )}
        >
            <span className="text-2xl">{emoji.emoji}</span>
        </Button>
    )
}
export function EmojiPickerList(props: ComponentProps<typeof Frimousse.List>) {
    return (
        <Frimousse.List
            {...props}
            components={{
                CategoryHeader: EmojiPickerCategoryHeader,
                Emoji: EmojiPickerEmoji,
                Row: EmojiPickerRow,
                ...props.components,
            }}
        />
    )
}

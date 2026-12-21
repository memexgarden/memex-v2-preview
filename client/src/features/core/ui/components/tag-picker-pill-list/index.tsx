import { Group } from '@/features/core/ui/coss/group'
import { Button } from '@/features/core/ui/coss/button'
import type { ComponentProps, MouseEvent, MouseEventHandler } from 'react'
import { SourceIcon } from '@/features/icons/source-icon'
import type { IconSource } from '@/features/icons/types'
import type { TagEntity } from '../../../../../../../common/src/features/page-interactions/types'
import { HashIcon, XIcon } from '@/features/icons'
import { useLogic } from '@/features/core/logic/use-logic'
import { TagPickerPillListLogic } from './logic'

export interface TagPickerPillListProps {
    tags: TagEntity[]
    triggerLabel?: string
    triggerAriaLabel?: string
    triggerIcon?: IconSource
    showTrigger?: boolean
    isDisabled?: boolean
    hoveringTagId?: string | null
    onTriggerClick?: MouseEventHandler<HTMLElement>
    onTagClick?: (tagId: string, event: MouseEvent) => void
    onTagRemoveClick?: (tagId: string, event: MouseEvent) => void
    onTagMouseEnter?: (tagId: string) => void
    onTagMouseLeave?: () => void
    getTagIcon?: (tag: TagEntity) => IconSource
    getTagLabel?: (tag: TagEntity) => string
    firstTagRef?: (element: HTMLElement | null) => void
    triggerRef?: (element: HTMLElement | null) => void
    triggerTestId?: string
    triggerPosition?: 'start' | 'end'
    inline?: boolean
}

export function TagPickerPillList(props: TagPickerPillListProps) {
    const { logic, state } = useLogic({
        LogicClass: TagPickerPillListLogic,
        deps: {},
    })
    const { firstTagRef, triggerRef } = props
    const visibleTags = props.tags.filter((tag) => tag.hidden !== true)
    const showTrigger = props.showTrigger ?? visibleTags.length === 0
    const trigger = showTrigger && (
        <Button
            ref={triggerRef}
            variant="outline"
            size="sm"
            type="button"
            data-testid={props.triggerTestId}
            aria-label={props.triggerAriaLabel}
            data-result-card-interactive="true"
            data-result-card-tag-pill="true"
            disabled={props.isDisabled}
            onClick={props.onTriggerClick}
        >
            {props.triggerIcon && <SourceIcon icon={props.triggerIcon} />}
            {props.triggerLabel ?? 'unsorted'}
        </Button>
    )
    const content = (
        <>
            {props.triggerPosition === 'start' ? trigger : null}
            {visibleTags.map((tag, index) => {
                const isRemoveVisible =
                    !props.isDisabled &&
                    (props.hoveringTagId === tag.id ||
                        state.focusedTagId === tag.id)
                const tagIcon = props.getTagIcon?.(tag) ?? HashIcon
                const tagLabel = props.getTagLabel?.(tag) ?? tag.name
                return (
                    <Group
                        key={tag.id}
                        data-tag-id={tag.id}
                        ref={index === 0 ? firstTagRef : undefined}
                        data-result-card-interactive="true"
                        data-result-card-tag-pill="true"
                        onMouseEnter={() => props.onTagMouseEnter?.(tag.id)}
                        onMouseLeave={() => props.onTagMouseLeave?.()}
                        onFocus={() => logic.focusTag(tag.id)}
                        onBlur={logic.blurTag}
                    >
                        <Button
                            variant="outline"
                            size="sm"
                            disabled={props.isDisabled}
                            onClick={(event) =>
                                props.onTagClick?.(tag.id, event)
                            }
                        >
                            <span>
                                <SourceIcon icon={tagIcon} />
                            </span>
                            {tagLabel}
                        </Button>
                        {props.onTagRemoveClick && isRemoveVisible ? (
                            <Button
                                variant="outline"
                                size="icon-sm"
                                disabled={props.isDisabled}
                                aria-label={`Remove ${tagLabel}`}
                                onClick={(event) => {
                                    event.stopPropagation()
                                    props.onTagRemoveClick?.(tag.id, event)
                                }}
                            >
                                <XIcon className="shrink-0" />
                            </Button>
                        ) : null}
                    </Group>
                )
            })}
            {props.triggerPosition === 'start' ? null : trigger}
        </>
    )
    return props.inline ? (
        content
    ) : (
        <div className="flex flex-wrap items-center gap-2">{content}</div>
    )
}

export function TagPillGroup(props: ComponentProps<'div'>) {
    return <div {...props} />
}

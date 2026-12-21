import type { KeyboardEvent } from 'react'
import { focusOnMount } from '@/features/core/ui/focus-on-mount'
import { Button } from '@/features/core/ui/coss/button'
import { Input } from '@/features/core/ui/coss/input'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { CheckIcon, Trash2Icon, XIcon } from '@/features/icons'
import type { TagPickerLogic, TagPickerLogicState } from './tag-picker-logic'

export type TagPickerEditNode = Parameters<
    TagPickerLogic['deleteOrRemoveNode']
>[1]

export function TagPickerEditRow({
    tagNode,
    state,
    logic,
    isTouchMode,
    stopKeyPropagation,
}: {
    tagNode: TagPickerEditNode
    state: TagPickerLogicState
    logic: TagPickerLogic
    isTouchMode: boolean
    stopKeyPropagation: (event: KeyboardEvent<HTMLInputElement>) => void
}) {
    const isNewEntry = tagNode.id === 'new-entry'

    return (
        <div
            data-feature-part={'EditContainer'}
            className={cn(
                'flex items-center gap-2 py-1 px-3 w-full',
                undefined,
            )}
        >
            <Input
                ref={focusOnMount}
                value={
                    isNewEntry
                        ? (state.newEntryName ?? '')
                        : (state.editingTagName ?? '')
                }
                onChange={(event) =>
                    ((val) => logic.setEditingTagName(val))(event.target.value)
                }
                onKeyDown={logic.handleKeyboardEvent}
                onKeyUp={stopKeyPropagation}
                aria-label={
                    tagNode.type === 'folder' ? 'Folder name' : 'Tag name'
                }
                size={isTouchMode ? 'default' : 'sm'}
                data-feature-part={'EditTextField'}
                className={cn('flex-1', isTouchMode ? cn('') : '', undefined)}
            />
            {!isNewEntry && tagNode.type !== 'folder' ? (
                <LazyTooltip
                    render={<span className="inline-flex" />}
                    side={
                        'top'.split('-')[0] as
                            | 'top'
                            | 'bottom'
                            | 'left'
                            | 'right'
                    }
                    content={'+shift to only remove as folder member'}
                >
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Delete ${tagNode.type === 'tag' ? 'tag' : 'folder'}`}
                        onClick={(event) =>
                            logic.deleteOrRemoveNode(event, tagNode)
                        }
                    >
                        <Trash2Icon size="18px" className="shrink-0" />
                    </Button>
                </LazyTooltip>
            ) : null}
            <Button
                variant="ghost"
                size="icon-sm"
                aria-label={isNewEntry ? 'Cancel new entry' : 'Cancel rename'}
                onClick={(event) => logic.cancelEntryEdit(event, isNewEntry)}
            >
                <XIcon size="18px" className="shrink-0" />
            </Button>
            <Button
                variant="ghost"
                size="icon-sm"
                aria-label={isNewEntry ? 'Confirm new entry' : 'Confirm rename'}
                onClick={(event) => logic.confirmEntryEdit(event, isNewEntry)}
            >
                <CheckIcon size="18px" className="shrink-0" />
            </Button>
        </div>
    )
}

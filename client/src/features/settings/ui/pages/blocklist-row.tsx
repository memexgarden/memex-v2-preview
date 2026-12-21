import { useUIContext } from '@/ui-scripts/context-provider'
import { Field, FieldDescription } from '@/features/core/ui/coss/field'
import { Input } from '@/features/core/ui/coss/input'
import { Button } from '@/features/core/ui/coss/button'
import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
} from '@/features/core/ui/coss/input-group'
import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { useLogic } from '@/features/core/logic/use-logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { BlocklistLogic } from '../blocklist-logic'
import {
    CheckIcon,
    PlusIcon,
    SquarePenIcon,
    Trash2Icon,
} from '@/features/icons'

export function BlocklistRow({
    label,
    initialValue,
    onSave,
    currentUrl,
    shouldAlwaysShowQuickAddButtons,
}: {
    label: string
    initialValue: string[]
    onSave: (value: string[]) => void
    currentUrl?: string
    shouldAlwaysShowQuickAddButtons: boolean
}) {
    const { services } = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: BlocklistLogic,
        deps: { logger: services.logger },
        inputs: {
            initialValue,
            onSave,
            currentUrl,
        },
    })
    const { entries, inputValue, editingIndex, editingValue } = state
    const { focusEditInput } = logic
    return (
        <Field
            className={
                'group @container/setting-row mx-6 my-4 min-h-12 justify-center'
            }
            data-slot={'setting-row'}
        >
            <div className="flex w-full flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-medium">{label}</h3>
                </div>
                <div className="flex items-center gap-2">
                    {
                        <div
                            data-always-show={shouldAlwaysShowQuickAddButtons}
                            className={cn(
                                'flex items-center gap-2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100',
                                shouldAlwaysShowQuickAddButtons &&
                                    'opacity-100',
                            )}
                        >
                            {
                                <>
                                    <Button
                                        onClick={() => logic.quickAdd('url')}
                                        variant={'outline'}
                                        size={'xs'}
                                    >
                                        {'This URL'}
                                    </Button>
                                    <Button
                                        onClick={() => logic.quickAdd('domain')}
                                        variant={'outline'}
                                        size={'xs'}
                                    >
                                        {'This Domain'}
                                    </Button>
                                </>
                            }
                        </div>
                    }
                </div>
            </div>
            <InputGroup>
                <InputGroupInput
                    placeholder="Add entries (comma separated)"
                    value={inputValue}
                    onChange={(event) =>
                        logic.setInputValue(event.target.value)
                    }
                    aria-label={`Add ${label} entries`}
                    onKeyDown={logic.handleAddInputKeyDown}
                />
                <InputGroupAddon align="inline-end">
                    <Button
                        onClick={logic.addEntries}
                        variant="ghost"
                        size="xs"
                    >
                        <PlusIcon className="shrink-0" />
                        {'Add'}
                    </Button>
                </InputGroupAddon>
            </InputGroup>
            {entries.length === 0 ? (
                <FieldDescription>{'No blocked entries.'}</FieldDescription>
            ) : (
                <ScrollArea
                    className={cn(
                        'rounded-lg border',
                        entries.length > 5 && 'h-48',
                    )}
                >
                    <div className="flex flex-col gap-1 p-1">
                        {entries.map((entry, index) => (
                            <div
                                key={`${entry}-${index}`}
                                className="flex min-h-8 items-center justify-between gap-2 px-2 text-sm"
                            >
                                {editingIndex === index ? (
                                    <>
                                        <Input
                                            ref={focusEditInput}
                                            value={editingValue}
                                            className="min-w-0 flex-1"
                                            onChange={(event) =>
                                                logic.setEditingValue(
                                                    event.target.value,
                                                )
                                            }
                                            aria-label={`Edit ${label} entry`}
                                            onKeyDown={(event) =>
                                                logic.handleEditInputKeyDown(
                                                    event,
                                                    index,
                                                )
                                            }
                                            size="sm"
                                        />
                                        <Button
                                            onClick={() =>
                                                logic.saveEdit(index)
                                            }
                                            aria-label="Save entry"
                                            variant="ghost"
                                            size="icon-xs"
                                        >
                                            <CheckIcon className="shrink-0" />
                                        </Button>
                                    </>
                                ) : (
                                    <>
                                        <LazyTooltip
                                            render={
                                                <div className="min-w-0 flex-1 truncate" />
                                            }
                                            content={entry}
                                        >
                                            {entry}
                                        </LazyTooltip>
                                        <div className="flex items-center gap-1">
                                            <Button
                                                onClick={() =>
                                                    logic.setEditing(
                                                        index,
                                                        entries[index],
                                                    )
                                                }
                                                aria-label="Edit entry"
                                                variant="ghost"
                                                size="icon-xs"
                                            >
                                                <SquarePenIcon className="shrink-0" />
                                            </Button>
                                            <Button
                                                onClick={() =>
                                                    logic.deleteEntry(index)
                                                }
                                                aria-label="Delete entry"
                                                variant="ghost"
                                                size="icon-xs"
                                            >
                                                <Trash2Icon className="shrink-0" />
                                            </Button>
                                        </div>
                                    </>
                                )}
                            </div>
                        ))}
                    </div>
                </ScrollArea>
            )}
        </Field>
    )
}

import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import type { FC, ReactNode } from 'react'
import { Button } from '@/features/core/ui/coss/button'
import { Input } from '@/features/core/ui/coss/input'
import {
    InputGroup,
    InputGroupInput,
} from '@/features/core/ui/coss/input-group'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    Select,
    SelectItem,
    SelectPopup,
    SelectTrigger,
    SelectValue,
} from '@/features/core/ui/components/responsive-select'
import { Textarea } from '@/features/core/ui/coss/textarea'
import { Toggle } from '@/features/core/ui/coss/toggle'
import { useLogic } from '@/features/core/logic/use-logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { CONTENT_TYPE_FILTER_PILL_OPTIONS } from '@/features/core/ui/components/supported-content-pills'
import { SourceIcon } from '@/features/icons/source-icon'
import {
    formatRuleDateTimeLocal,
    getRuleConditionParts,
    normalizeRuleRoot,
    RULE_CONDITION_KIND_LABELS,
    type RuleCondition,
    type RuleConditionKind,
    type RuleExpression,
    type RulePath,
    type RuleTag,
} from './expression'
import {
    getRulePathKey,
    RulesDesignerLogic,
    type RulesDesignerInputs,
    type RulesDesignerState,
} from './logic'
import { CircleXIcon, MinusIcon, PlusIcon } from '@/features/icons'

export * from './expression'
export type { RulesDesignerInputs } from './logic'

type RuleSelectOption = { value: string; label: string; icon?: ReactNode }

type RuleNodeContext = {
    logic: RulesDesignerLogic
    state: RulesDesignerState
    kinds: readonly RuleConditionKind[]
    tags: readonly RuleTag[]
}

const GROUP_OPERATOR_OPTIONS: RuleSelectOption[] = [
    { value: 'AND', label: 'and' },
    { value: 'OR', label: 'or' },
]

const CONTENT_TYPE_OPTIONS: RuleSelectOption[] =
    CONTENT_TYPE_FILTER_PILL_OPTIONS.map(
        ({ type, label, icon, originalImage }) => ({
            value: type,
            label,
            icon: (
                <SourceIcon
                    icon={icon}
                    size={16}
                    className="size-4"
                    originalImage={originalImage}
                />
            ),
        }),
    )

function getRemoveLabel(node: RuleExpression, depth: number): string {
    if (depth === 0) return 'Clear all conditions'
    return getRuleConditionParts(node)
        ? 'Remove condition'
        : 'Remove group and its conditions'
}

/** Select bound to the overlay system, opened through the designer Logic. */
const RuleSelect: FC<{
    context: RuleNodeContext
    selectKey: string
    value: string
    options: RuleSelectOption[]
    ariaLabel: string
    placeholder?: string
    className?: string
    onValueChange: (value: unknown) => void
}> = ({
    context,
    selectKey,
    value,
    options,
    ariaLabel,
    placeholder,
    className,
    onValueChange,
}) => {
    const { logic, state } = context
    const overlay = useResponsiveOverlay({
        kind: 'select',
        isOpen: state.openSelectKey === selectKey,
        onClose: () => logic.setOpenSelectKey(null),
    })
    const selected = options.find((option) => option.value === value)
    return (
        <Select
            {...overlay.rootProps}
            {...overlay.modalProps}
            value={value === '' ? null : value}
            onOpenChange={(open, details) =>
                logic.changeSelectOpen(
                    selectKey,
                    open,
                    details,
                    overlay.rootProps.onOpenChange,
                )
            }
            onValueChange={onValueChange}
        >
            <SelectTrigger
                size="sm"
                aria-label={ariaLabel}
                className={className}
            >
                <SelectValue placeholder={placeholder}>
                    {selected ? (
                        <span className="flex min-w-0 items-center gap-2">
                            {selected.icon}
                            <span className="truncate">{selected.label}</span>
                        </span>
                    ) : undefined}
                </SelectValue>
            </SelectTrigger>
            <SelectPopup
                {...overlay.positionProps}
                portalProps={overlay.portalProps}
                {...overlay.popupProps}
                {...overlay.focusProps}
                alignItemWithTrigger={false}
            >
                {options.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                        <span className="flex min-w-0 items-center gap-2">
                            {option.icon}
                            <span className="truncate">{option.label}</span>
                        </span>
                    </SelectItem>
                ))}
            </SelectPopup>
        </Select>
    )
}

const RuleRemoveButton: FC<{
    label: string
    className?: string
    onRemove: () => void
}> = ({ label, className, onRemove }) => (
    <LazyTooltip
        render={
            <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className={className}
                aria-label={label}
                onClick={onRemove}
            >
                <MinusIcon aria-hidden className="size-3.5" />
            </Button>
        }
        side="top"
        content={label}
    />
)

const RuleConditionValue: FC<{
    context: RuleNodeContext
    path: RulePath
    condition: RuleCondition
}> = ({ context, path, condition }) => {
    const { logic, state, tags } = context
    const pathKey = getRulePathKey(path)
    if (condition.type === 'keyword') {
        return (
            <Input
                ref={
                    state.focusKeywordPathKey === pathKey
                        ? logic.focusKeywordInput
                        : undefined
                }
                size="sm"
                className="min-w-32 flex-1"
                value={condition.text}
                placeholder="Word or phrase"
                aria-label="Keyword"
                onChange={(event) =>
                    logic.setKeyword(path, event.currentTarget.value)
                }
                onKeyDown={(event) => logic.handleKeywordKeyDown(path, event)}
            />
        )
    }
    if (condition.type === 'contentType') {
        return (
            <RuleSelect
                context={context}
                selectKey={`${pathKey}:value`}
                value={condition.contentType}
                options={CONTENT_TYPE_OPTIONS}
                ariaLabel="Content type"
                className="min-w-32 flex-1"
                onValueChange={(value) => logic.selectContentType(path, value)}
            />
        )
    }
    if (condition.type === 'tag') {
        const tagOptions = tags.map((tag) => ({
            value: tag.id,
            label: tag.name,
        }))
        const options =
            condition.tagId &&
            !tagOptions.some((option) => option.value === condition.tagId)
                ? [
                      { value: condition.tagId, label: 'Unknown tag' },
                      ...tagOptions,
                  ]
                : tagOptions
        return (
            <RuleSelect
                context={context}
                selectKey={`${pathKey}:value`}
                value={condition.tagId}
                options={options}
                ariaLabel="Tag"
                placeholder="Choose tag"
                className="min-w-32 flex-1"
                onValueChange={(value) => logic.selectTag(path, value)}
            />
        )
    }
    if (condition.type === 'created') {
        return (
            <>
                <Input
                    size="sm"
                    type="datetime-local"
                    className="min-w-32 flex-1"
                    aria-label="Created from"
                    value={formatRuleDateTimeLocal(condition.start)}
                    onChange={(event) =>
                        logic.setCreatedStart(path, event.currentTarget.value)
                    }
                />
                <Input
                    size="sm"
                    type="datetime-local"
                    className="min-w-32 flex-1"
                    aria-label="Created until"
                    value={formatRuleDateTimeLocal(condition.end)}
                    onChange={(event) =>
                        logic.setCreatedEnd(path, event.currentTarget.value)
                    }
                />
            </>
        )
    }
    return null
}

const RuleNodeEditor: FC<{
    context: RuleNodeContext
    node: RuleExpression
    path: RulePath
    depth: number
}> = ({ context, node, path, depth }) => {
    const { logic, kinds } = context
    const pathKey = getRulePathKey(path)
    const removeLabel = getRemoveLabel(node, depth)
    const condition = getRuleConditionParts(node)

    if (condition) {
        const kindLabel = RULE_CONDITION_KIND_LABELS[condition.condition.type]
        const isAiPrompt = condition.condition.type === 'ai'
        return (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-border/70 bg-background/60 px-2 py-2">
                <Toggle
                    pressed={condition.negated}
                    onPressedChange={(pressed) =>
                        logic.setNegated(path, pressed)
                    }
                    aria-label={`Negate ${kindLabel.toLowerCase()} condition`}
                    variant="outline"
                    size="sm"
                    className="min-w-10"
                >
                    Not
                </Toggle>
                <RuleSelect
                    context={context}
                    selectKey={`${pathKey}:kind`}
                    value={condition.condition.type}
                    options={kinds.map((kind) => ({
                        value: kind,
                        label: RULE_CONDITION_KIND_LABELS[kind],
                    }))}
                    ariaLabel="Condition"
                    className="w-36"
                    onValueChange={(value) =>
                        logic.selectConditionKind(path, value)
                    }
                />
                <RuleConditionValue
                    context={context}
                    path={path}
                    condition={condition.condition}
                />
                <RuleRemoveButton
                    label={removeLabel}
                    className={isAiPrompt ? 'ml-auto' : undefined}
                    onRemove={() => logic.remove(path)}
                />
                {condition.condition.type === 'ai' ? (
                    <Textarea
                        className="basis-full"
                        value={condition.condition.prompt}
                        placeholder="Describe when this rule should match"
                        aria-label="AI prompt"
                        rows={3}
                        onChange={(event) =>
                            logic.setAiPrompt(path, event.currentTarget.value)
                        }
                    />
                ) : null}
            </div>
        )
    }

    if (node.type === 'not') {
        return (
            <div
                className={cn(
                    'space-y-2 rounded-lg border border-border/70 bg-muted/20 p-2',
                    depth > 0 && 'border-border/50 bg-background/50',
                )}
            >
                <div className="flex items-center gap-2">
                    <Toggle
                        pressed
                        onPressedChange={(pressed) =>
                            logic.setNegated(path, pressed)
                        }
                        aria-label="Negate group"
                        variant="outline"
                        size="sm"
                        className="min-w-10"
                    >
                        Not
                    </Toggle>
                    <RuleRemoveButton
                        label={removeLabel}
                        className="ml-auto"
                        onRemove={() => logic.remove(path)}
                    />
                </div>
                <div className="relative pl-4">
                    <span
                        className="absolute top-0 bottom-0 left-1.5 w-px bg-border/70"
                        aria-hidden
                    />
                    <span
                        className="absolute top-4 left-1.5 h-px w-2.5 bg-border/70"
                        aria-hidden
                    />
                    <RuleNodeEditor
                        context={context}
                        node={node.child}
                        path={[...path, 0]}
                        depth={depth + 1}
                    />
                </div>
            </div>
        )
    }

    if (node.type !== 'group') return null

    return (
        <div
            className={cn(
                'space-y-2 rounded-lg border border-border/60 bg-muted/10 p-2',
                depth > 0 && 'border-border/70 bg-background/55',
            )}
        >
            <div className="flex flex-wrap items-center gap-2">
                <RuleSelect
                    context={context}
                    selectKey={`${pathKey}:operator`}
                    value={node.operator}
                    options={GROUP_OPERATOR_OPTIONS}
                    ariaLabel="Group operator"
                    className="w-24 min-w-0"
                    onValueChange={(value) =>
                        logic.selectGroupOperator(path, value)
                    }
                />
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => logic.addCondition(path)}
                >
                    <PlusIcon className="size-3.5" />
                    Condition
                </Button>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => logic.addGroup(path)}
                >
                    <PlusIcon className="size-3.5" />
                    Group
                </Button>
                <RuleRemoveButton
                    label={removeLabel}
                    className="ml-auto"
                    onRemove={() => logic.remove(path)}
                />
            </div>
            <div className="space-y-2">
                {node.children.map((child, index) => (
                    <div key={index} className="relative pl-4">
                        <span
                            className={cn(
                                'absolute top-0 bottom-0 left-1.5 w-px',
                                depth === 0 ? 'bg-border' : 'bg-border/70',
                            )}
                            aria-hidden
                        />
                        <span
                            className={cn(
                                'absolute top-4 left-1.5 h-px w-2.5',
                                depth === 0 ? 'bg-border' : 'bg-border/70',
                            )}
                            aria-hidden
                        />
                        <RuleNodeEditor
                            context={context}
                            node={child}
                            path={[...path, index]}
                            depth={depth + 1}
                        />
                    </div>
                ))}
            </div>
        </div>
    )
}

/**
 * Rule editor modelled on the when-clause editor of T3 Code: a text field
 * with the rule in copyable text form, above a tree of conditions and
 * groups that edits the same rule.
 */
export const RulesDesigner: FC<
    RulesDesignerInputs & {
        title: string
        /** Placeholder of the empty text field: what an empty rule means. */
        emptyLabel: string
    }
> = ({ title, emptyLabel, ...inputs }) => {
    const { logic, state } = useLogic({
        LogicClass: RulesDesignerLogic,
        deps: {},
        inputs,
    })
    const context: RuleNodeContext = {
        logic,
        state,
        kinds: inputs.kinds,
        tags: inputs.tags,
    }
    const value = normalizeRuleRoot(inputs.value)

    return (
        <div className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-col gap-2">
                <div className="text-base font-semibold text-foreground">
                    {title}
                </div>
                <div className="flex flex-col gap-1.5">
                    <InputGroup>
                        <InputGroupInput
                            size="sm"
                            className="font-mono"
                            value={state.expressionDraft}
                            placeholder={emptyLabel}
                            aria-invalid={state.parseError != null || undefined}
                            aria-label="Rule expression"
                            spellCheck={false}
                            onChange={(event) =>
                                logic.setExpressionDraft(
                                    event.currentTarget.value,
                                )
                            }
                        />
                    </InputGroup>
                </div>
                {state.parseError ? (
                    <div className="flex items-center gap-1.5 text-xs text-destructive">
                        <CircleXIcon className="size-3.5" />
                        {state.parseError}
                    </div>
                ) : null}
            </div>

            <div className="relative">
                <div inert={state.parseError != null}>
                    {value ? (
                        <RuleNodeEditor
                            context={context}
                            node={value}
                            path={[]}
                            depth={0}
                        />
                    ) : (
                        <div className="rounded-md border border-dashed border-border/80 bg-muted/15 p-3">
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    type="button"
                                    size="sm"
                                    onClick={logic.addRootCondition}
                                >
                                    <PlusIcon className="size-3.5" />
                                    Condition
                                </Button>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={logic.addRootGroup}
                                >
                                    <PlusIcon className="size-3.5" />
                                    Group
                                </Button>
                            </div>
                        </div>
                    )}
                </div>
                {state.parseError ? (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg border border-destructive/30 bg-background/75 p-4 text-center text-xs text-destructive backdrop-blur-xs">
                        Fix the expression above to continue editing visually.
                    </div>
                ) : null}
            </div>
        </div>
    )
}

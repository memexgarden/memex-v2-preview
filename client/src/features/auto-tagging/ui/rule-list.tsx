import type { FC } from 'react'
import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import { Badge } from '@/features/core/ui/coss/badge'
import { Card, CardPanel } from '@/features/core/ui/coss/card'
import { Switch } from '@/features/core/ui/coss/switch'
import { Button } from '@/features/core/ui/coss/button'
import type {
    AutoTaggingRuleEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import { getAutoTaggingRuleText } from './logic'
import { ReadOnlyTagList } from './read-only-rule-conditions'
import { CheckIcon } from '@/features/icons'

type RuleListProps = {
    rules: AutoTaggingRuleEntity[]
    tags: TagEntity[]
    selectedRuleId?: string
    onSelectRule?: (ruleId: string) => void
    onEditRule?: (ruleId: string) => void
    enabledOverrides?: Record<string, boolean>
    onToggleEnabled?: (ruleId: string, enabled: boolean) => void
}

export const AutoTaggingRuleList: FC<RuleListProps> = ({
    rules,
    tags,
    selectedRuleId,
    onSelectRule,
    onEditRule,
    enabledOverrides = {},
    onToggleEnabled,
}) => {
    const selectRule = onSelectRule ?? onEditRule

    return (
        <ScrollArea
            data-feature-part={'RuleRows'}
            className={'flex flex-col flex-auto'}
        >
            <div className={'flex flex-col gap-2 p-4'}>
                {rules.map((rule) => (
                    <Card
                        key={rule.id}
                        data-auto-tagging-rule-id={rule.id}
                        data-selected={selectedRuleId === rule.id}
                        data-feature-part={'RuleRow'}
                        className="relative w-full"
                    >
                        <Button
                            aria-label={'Select auto-tagging rule'}
                            aria-pressed={selectedRuleId === rule.id}
                            onClick={() => selectRule?.(rule.id)}
                            data-feature-part={'RuleSelectButton'}
                            className="absolute inset-0 z-1 h-auto w-auto rounded-2xl sm:h-auto"
                            variant="ghost"
                            size="default"
                        ></Button>
                        <CardPanel>
                            <div className="flex items-center justify-between gap-3">
                                {rule.missing_tag ? (
                                    <Badge variant="warning">Missing tag</Badge>
                                ) : (
                                    <ReadOnlyTagList
                                        tags={tags}
                                        selectedTagIds={rule.add_tag_ids}
                                    />
                                )}
                                <span className="relative z-2 flex shrink-0 items-center gap-2">
                                    {selectedRuleId === rule.id ? (
                                        <CheckIcon
                                            role="img"
                                            aria-label="Selected rule"
                                            className="size-4"
                                        />
                                    ) : null}
                                    {onToggleEnabled ? (
                                        <Switch
                                            aria-label="Rule enabled"
                                            checked={
                                                enabledOverrides[rule.id] ??
                                                rule.enabled
                                            }
                                            onCheckedChange={(checked) =>
                                                void onToggleEnabled(
                                                    rule.id,
                                                    checked,
                                                )
                                            }
                                        />
                                    ) : null}
                                </span>
                            </div>
                            <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">
                                {getAutoTaggingRuleText(
                                    rule.condition_expression,
                                    tags,
                                ) || 'No conditions'}
                            </p>
                        </CardPanel>
                    </Card>
                ))}
            </div>
        </ScrollArea>
    )
}

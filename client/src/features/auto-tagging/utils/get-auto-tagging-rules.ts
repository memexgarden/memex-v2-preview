import type { AutoTaggingRuleEntity } from '@app/common/features/page-interactions/types'

export function getAutoTaggingRules(
    state:
        | Readonly<{ rulesById: Record<string, AutoTaggingRuleEntity> }>
        | undefined,
): AutoTaggingRuleEntity[] {
    return Object.values(state?.rulesById ?? {}).sort(
        (left, right) => right.created_at - left.created_at,
    )
}

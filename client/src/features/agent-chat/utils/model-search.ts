import type { OpenRouterModelSummary } from '@app/common/features/ai-chat/types'

export function filterOpenRouterModelsBySearchQuery(
    models: OpenRouterModelSummary[],
    query: string,
): OpenRouterModelSummary[] {
    const queryTerms = query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter((term) => term.length > 0)

    if (!queryTerms.length) {
        return models
    }

    return models.filter((model) => {
        const searchableWords = `${model.name} ${model.id}`
            .toLowerCase()
            .split(/[^a-z0-9.]+/i)
            .filter((word) => word.length > 0)

        return queryTerms.every((term) =>
            searchableWords.some((word) => word.includes(term)),
        )
    })
}

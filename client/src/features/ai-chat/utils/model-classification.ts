import {
    AI_CHAT_CHEAP_GOOD_MODEL_IDS,
    AI_CHAT_MODEL_CLASSIFICATION_LABELS,
    AI_CHAT_MODEL_CLASSIFICATION_ORDER,
    AI_CHAT_MODEL_CLASSIFICATIONS,
    AI_CHAT_TRIAL_DEFAULT_MODEL_ID,
} from '@app/common/features/ai-chat/constants'
import type { AIChatModelClassification } from '@app/common/features/ai-chat/types'

export type AIChatModelClassificationSection<TModel extends { id: string }> = {
    id: AIChatModelClassification | 'unclassified'
    title?: string
    models: TModel[]
}

const AI_CHAT_CHEAP_GOOD_MODEL_ORDER = new Map(
    (AI_CHAT_CHEAP_GOOD_MODEL_IDS as readonly string[]).map(
        (modelId, index) => [modelId, index],
    ),
)

export function getAIChatModelClassification(
    modelId: string,
): AIChatModelClassification | undefined {
    return AI_CHAT_MODEL_CLASSIFICATIONS[modelId]
}

export function isAIChatModelAvailableToFreeUser(modelId: string): boolean {
    return modelId === AI_CHAT_TRIAL_DEFAULT_MODEL_ID
}

export function groupAIChatModelsByClassification<
    TModel extends { id: string },
>(
    models: TModel[],
    options?: {
        includeUnclassified?: boolean
        unclassifiedTitle?: string
    },
): Array<AIChatModelClassificationSection<TModel>> {
    const modelsByClassification = new Map<
        AIChatModelClassification,
        TModel[]
    >()
    const unclassifiedModels: TModel[] = []

    for (const model of models) {
        const classification = getAIChatModelClassification(model.id)
        if (!classification) {
            unclassifiedModels.push(model)
            continue
        }

        const classificationModels =
            modelsByClassification.get(classification) ?? []
        classificationModels.push(model)
        modelsByClassification.set(classification, classificationModels)
    }

    const sections: Array<AIChatModelClassificationSection<TModel>> =
        AI_CHAT_MODEL_CLASSIFICATION_ORDER.flatMap((classification) => {
            const classificationModels =
                modelsByClassification.get(classification) ?? []
            if (classificationModels.length === 0) {
                return []
            }
            const sectionModels =
                classification === 'quick-and-good-enough'
                    ? [...classificationModels].sort(
                          (firstModel, secondModel) => {
                              const firstIndex =
                                  AI_CHAT_CHEAP_GOOD_MODEL_ORDER.get(
                                      firstModel.id,
                                  ) ?? Number.MAX_SAFE_INTEGER
                              const secondIndex =
                                  AI_CHAT_CHEAP_GOOD_MODEL_ORDER.get(
                                      secondModel.id,
                                  ) ?? Number.MAX_SAFE_INTEGER

                              return firstIndex - secondIndex
                          },
                      )
                    : classificationModels

            return [
                {
                    id: classification,
                    title: AI_CHAT_MODEL_CLASSIFICATION_LABELS[classification],
                    models: sectionModels,
                },
            ]
        })

    if (options?.includeUnclassified && unclassifiedModels.length > 0) {
        const section: AIChatModelClassificationSection<TModel> = {
            id: 'unclassified',
            models: unclassifiedModels,
        }
        if (options.unclassifiedTitle) {
            section.title = options.unclassifiedTitle
        }
        sections.push(section)
    }

    return sections
}

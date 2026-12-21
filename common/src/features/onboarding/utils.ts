import type {
    OnboardingPathDoc,
    OnboardingQuestionnaire,
    OnboardingPersistedProgressId,
    OnboardingStatus,
    OnboardingRuntimeContext,
} from './types'

export const ONBOARDING_OVERLAY_PAUSED_PROGRESS_ID = 'overlay-paused' as const

const DEFAULT_QUESTIONNAIRE: OnboardingQuestionnaire = {
    features: [],
    savingTargets: [],
    integrations: [],
    customIntegrationText: null,
    goals: [],
    customGoalText: null,
    customSavingTargetText: null,
}

export function normalizeQuestionnaire(
    questionnaire: Partial<OnboardingQuestionnaire> | null | undefined,
): OnboardingQuestionnaire {
    return {
        features: Array.from(new Set(questionnaire?.features ?? [])),
        savingTargets: Array.from(new Set(questionnaire?.savingTargets ?? [])),
        integrations: Array.from(new Set(questionnaire?.integrations ?? [])),
        customIntegrationText: questionnaire?.customIntegrationText?.trim()
            ?.length
            ? questionnaire.customIntegrationText.trim()
            : null,
        goals: Array.from(new Set(questionnaire?.goals ?? [])),
        customGoalText: questionnaire?.customGoalText?.trim()?.length
            ? questionnaire.customGoalText.trim()
            : null,
        customSavingTargetText: questionnaire?.customSavingTargetText?.trim()
            ?.length
            ? questionnaire.customSavingTargetText.trim()
            : null,
    }
}

function createNormalizedPath(params?: {
    status?: OnboardingStatus
    questionnaire?: Partial<OnboardingQuestionnaire> | null
    progress?: Record<string, unknown> | null
}): OnboardingPathDoc {
    const normalizedProgressEntries = Object.entries(
        params?.progress ?? {},
    ).flatMap(([key, value]): [OnboardingPersistedProgressId, string][] =>
        typeof value === 'string' && value.length > 0
            ? [[key as OnboardingPersistedProgressId, value]]
            : [],
    )

    return {
        version: 3,
        status: params?.status === 'aborted' ? params.status : 'in_progress',
        questionnaire: normalizeQuestionnaire(
            params?.questionnaire ?? DEFAULT_QUESTIONNAIRE,
        ),
        progress: Object.fromEntries(normalizedProgressEntries),
    }
}

export function normalizeOnboardingPath(path: unknown): OnboardingPathDoc {
    if (!path || typeof path !== 'object' || Array.isArray(path)) {
        return createNormalizedPath()
    }

    const candidate = path as {
        version?: unknown
        status?: unknown
        questionnaire?: Partial<OnboardingQuestionnaire>
        progress?: Record<string, unknown>
    }

    if (candidate.version === 3) {
        return createNormalizedPath({
            status:
                candidate.status === 'aborted'
                    ? candidate.status
                    : 'in_progress',
            questionnaire: candidate.questionnaire,
            progress: candidate.progress,
        })
    }

    const legacyCandidate = path as {
        status?: unknown
        questionnaire?: Partial<OnboardingQuestionnaire>
    }

    return createNormalizedPath({
        status:
            legacyCandidate.status === 'aborted'
                ? legacyCandidate.status
                : 'in_progress',
        questionnaire: legacyCandidate.questionnaire,
    })
}

export function isOnboardingOverlayHidden(path: OnboardingPathDoc): boolean {
    const normalizedPath = normalizeOnboardingPath(path)

    return (
        normalizedPath.status === 'in_progress' &&
        normalizedPath.progress[ONBOARDING_OVERLAY_PAUSED_PROGRESS_ID] != null
    )
}

export function createInitialOnboardingPath(_params?: {
    now?: string
    platform?: OnboardingRuntimeContext['platform']
    userId?: string
    extensionInstalled?: boolean
}): OnboardingPathDoc {
    return createNormalizedPath()
}

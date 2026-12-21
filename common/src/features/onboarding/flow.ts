import {
    ONBOARDING_OVERLAY_PAUSED_PROGRESS_ID,
    normalizeOnboardingPath,
    normalizeQuestionnaire,
    isOnboardingOverlayHidden,
} from './utils'
export {
    ONBOARDING_OVERLAY_PAUSED_PROGRESS_ID,
    normalizeOnboardingPath,
    isOnboardingOverlayHidden,
} from './utils'
export { resolveOnboardingFlowTargetFromUrl } from './flow-definitions'
import type { UsageEntitlement } from '../entitlements/storage/types'
import {
    getOnboardingContentSaveSubstepId,
    getOnboardingContentTypeSelection,
    isOnboardingContentType,
} from './content-types'
import { EXTENSION_ONBOARDING_STARTED_PROGRESS_ID } from './extension-progress'
import {
    ONBOARDING_STEP_ORDER,
    getInPageOnboardingStepCopy as getInPageOnboardingStepCopyFromDefinitions,
    getOnboardingStepDefinition,
    getOnboardingStepEntryUrl as getOnboardingStepEntryUrlFromDefinitions,
    getOnboardingStepSubsteps,
    getOnboardingTutorialContentType,
    getRequiredSubstepIdsForStep,
    getVisibleOnboardingStepIds,
    normalizeOnboardingContentTypes,
    resolveOnboardingFlowTargetFromUrl,
} from './flow-definitions'
import type {
    OnboardingActionEvent,
    OnboardingAnnotationEvent,
    OnboardingContentType,
    OnboardingJourneyEntry,
    OnboardingPathDoc,
    OnboardingPersistedProgressId,
    OnboardingProgressId,
    OnboardingQuestionnaire,
    OnboardingQuestionnaireValidationResult,
    OnboardingResolvedState,
    OnboardingResolvedStep,
    OnboardingResolvedSubstep,
    OnboardingRuntimeContext,
    OnboardingStepId,
    OnboardingSubstepId,
    OnboardingSummarizeEvent,
} from './types'

const DEFAULT_RUNTIME_CONTEXT: OnboardingRuntimeContext = {
    platform: 'desktop',
    extensionInstalled: true,
}

function resolveRuntimeContext(
    runtime?: Partial<OnboardingRuntimeContext>,
): OnboardingRuntimeContext {
    return {
        platform: runtime?.platform ?? DEFAULT_RUNTIME_CONTEXT.platform,
        extensionInstalled:
            runtime?.extensionInstalled ??
            DEFAULT_RUNTIME_CONTEXT.extensionInstalled,
    }
}

function clonePath(path: OnboardingPathDoc): OnboardingPathDoc {
    return structuredClone(normalizeOnboardingPath(path))
}

function getProgressTimestamp(
    path: OnboardingPathDoc,
    progressId: OnboardingPersistedProgressId,
): string | undefined {
    return path.progress[progressId]
}

function setProgressTimestamp(
    path: OnboardingPathDoc,
    progressId: OnboardingPersistedProgressId,
    now: string,
) {
    if (!path.progress[progressId]) {
        path.progress[progressId] = now
    }
}

function getLatestTimestamp(timestamps: string[]): string | undefined {
    return timestamps.reduce<string | undefined>(
        (latest, timestamp) =>
            latest == null || timestamp > latest ? timestamp : latest,
        undefined,
    )
}

function getStepCompletedAt(params: {
    path: OnboardingPathDoc
    runtime: OnboardingRuntimeContext
    stepId: OnboardingStepId
}): string | undefined {
    const stepTimestamp = getProgressTimestamp(params.path, params.stepId)
    if (stepTimestamp) {
        return stepTimestamp
    }

    const requiredSubstepIds = getRequiredSubstepIdsForStep({
        questionnaire: params.path.questionnaire,
        runtime: params.runtime,
        stepId: params.stepId,
    })

    if (requiredSubstepIds.length === 0) {
        return undefined
    }

    const requiredTimestamps = requiredSubstepIds.flatMap((substepId) => {
        const completedAt = getProgressTimestamp(params.path, substepId)
        return completedAt ? [completedAt] : []
    })

    if (requiredTimestamps.length !== requiredSubstepIds.length) {
        return undefined
    }

    return getLatestTimestamp(requiredTimestamps)
}

function maybeMarkCompletedCompositeStep(params: {
    path: OnboardingPathDoc
    runtime: OnboardingRuntimeContext
    stepId: OnboardingStepId
    now: string
}) {
    const step = getOnboardingStepDefinition(params.stepId)
    if (step.kind !== 'content' && step.kind !== 'search') {
        return
    }

    const requiredSubstepIds = getRequiredSubstepIdsForStep({
        questionnaire: params.path.questionnaire,
        runtime: params.runtime,
        stepId: params.stepId,
    })

    if (
        requiredSubstepIds.length > 0 &&
        requiredSubstepIds.every((substepId) =>
            getProgressTimestamp(params.path, substepId),
        )
    ) {
        setProgressTimestamp(params.path, params.stepId, params.now)
    }
}

export function resolveOnboardingState(params: {
    path: OnboardingPathDoc
    runtime?: Partial<OnboardingRuntimeContext>
}): OnboardingResolvedState {
    const path = normalizeOnboardingPath(params.path)
    const runtime = resolveRuntimeContext(params.runtime)
    const visibleStepIds = getVisibleOnboardingStepIds({
        questionnaire: path.questionnaire,
        runtime,
    })
    const firstVisibleContentStepId =
        visibleStepIds.find(
            (stepId) => getOnboardingStepDefinition(stepId).kind === 'content',
        ) ?? null
    const stepOrder = visibleStepIds.filter((stepId) => {
        const step = getOnboardingStepDefinition(stepId)
        if (step.kind !== 'content' && step.kind !== 'search') {
            return true
        }

        const substeps = getOnboardingStepSubsteps({
            questionnaire: path.questionnaire,
            runtime,
            stepId,
        })

        return substeps.length > 0 || stepId === firstVisibleContentStepId
    })
    const isTerminalStatus = path.status !== 'in_progress'

    const completedAtByStepId = Object.fromEntries(
        stepOrder.map((stepId) => [
            stepId,
            isTerminalStatus
                ? (getProgressTimestamp(path, stepId) ?? 'completed')
                : getStepCompletedAt({ path, runtime, stepId }),
        ]),
    ) as Partial<Record<OnboardingStepId, string>>

    const currentStepId = isTerminalStatus
        ? null
        : (stepOrder.find((stepId) => !completedAtByStepId[stepId]) ?? null)

    const resolvedSteps: Partial<
        Record<OnboardingStepId, OnboardingResolvedStep>
    > = {}

    for (const stepId of stepOrder) {
        const stepDefinition = getOnboardingStepDefinition(stepId)
        const stepSubsteps = getOnboardingStepSubsteps({
            questionnaire: path.questionnaire,
            runtime,
            stepId,
        })
        const stepCompletedAt = completedAtByStepId[stepId]
        const substepCompletionTimestamps = Object.fromEntries(
            stepSubsteps.map((substep) => [
                substep.id,
                getProgressTimestamp(path, substep.id),
            ]),
        ) as Partial<Record<OnboardingSubstepId, string>>
        const firstIncompleteRequiredSubstepId =
            stepId !== currentStepId
                ? null
                : (stepSubsteps.find(
                      (substep) =>
                          substep.optional !== true &&
                          !substepCompletionTimestamps[substep.id],
                  )?.id ??
                  stepSubsteps.find(
                      (substep) => !substepCompletionTimestamps[substep.id],
                  )?.id ??
                  null)

        const resolvedSubsteps: OnboardingResolvedSubstep[] = stepSubsteps.map(
            (substep) => ({
                ...substep,
                stepId,
                status: substepCompletionTimestamps[substep.id]
                    ? 'completed'
                    : stepId === currentStepId &&
                        firstIncompleteRequiredSubstepId === substep.id
                      ? 'in_progress'
                      : 'upcoming',
                completedAt: substepCompletionTimestamps[substep.id],
            }),
        )

        resolvedSteps[stepId] = {
            id: stepId,
            title: stepDefinition.title,
            subtitle: stepDefinition.subtitle,
            kind: stepDefinition.kind,
            url: getOnboardingStepEntryUrlFromDefinitions({
                path,
                stepId,
                runtime,
            }),
            contentType: stepDefinition.contentType,
            status: stepCompletedAt
                ? 'completed'
                : stepId === currentStepId
                  ? 'in_progress'
                  : 'upcoming',
            completedAt: stepCompletedAt,
            substeps: resolvedSubsteps,
        }
    }

    return {
        stepOrder,
        currentStepId,
        steps: resolvedSteps,
    }
}

export function getOrderedOnboardingStepIds(
    path: OnboardingPathDoc,
    runtime?: Partial<OnboardingRuntimeContext>,
): OnboardingStepId[] {
    return resolveOnboardingState({ path, runtime }).stepOrder
}

export function getCurrentOnboardingStepId(
    path: OnboardingPathDoc,
    runtime?: Partial<OnboardingRuntimeContext>,
): OnboardingStepId | null {
    return resolveOnboardingState({ path, runtime }).currentStepId
}

export function getCurrentOnboardingSubstepId(
    path: OnboardingPathDoc,
    runtime?: Partial<OnboardingRuntimeContext>,
): OnboardingSubstepId | null {
    if (path.status !== 'in_progress') {
        return null
    }
    const state = resolveOnboardingState({ path, runtime })
    const currentStep =
        state.currentStepId != null ? state.steps[state.currentStepId] : null
    return (
        currentStep?.substeps.find(
            (substep) => substep.status === 'in_progress',
        )?.id ?? null
    )
}

export function getNextOnboardingStepId(
    path: OnboardingPathDoc,
    stepId: OnboardingStepId,
    runtime?: Partial<OnboardingRuntimeContext>,
): OnboardingStepId | null {
    const orderedStepIds = getOrderedOnboardingStepIds(path, runtime)
    const index = orderedStepIds.indexOf(stepId)
    return index >= 0 ? (orderedStepIds[index + 1] ?? null) : null
}

export function getPreviousOnboardingStepId(
    path: OnboardingPathDoc,
    stepId: OnboardingStepId,
    runtime?: Partial<OnboardingRuntimeContext>,
): OnboardingStepId | null {
    const orderedStepIds = getOrderedOnboardingStepIds(path, runtime)
    const index = orderedStepIds.indexOf(stepId)
    return index > 0 ? (orderedStepIds[index - 1] ?? null) : null
}

export function getOnboardingStepEntryUrl(
    path: OnboardingPathDoc,
    stepId: OnboardingStepId | null,
    runtime?: Partial<OnboardingRuntimeContext>,
): string | null {
    return getOnboardingStepEntryUrlFromDefinitions({
        path: normalizeOnboardingPath(path),
        stepId,
        runtime: resolveRuntimeContext(runtime),
    })
}

export function validateOnboardingQuestionnaire(
    questionnaire: OnboardingQuestionnaire,
): OnboardingQuestionnaireValidationResult {
    const errors: OnboardingQuestionnaireValidationResult['errors'] = {}

    if ((questionnaire.goals?.length ?? 0) === 0) {
        errors.goals = 'Select at least one goal.'
    }
    if (
        normalizeOnboardingContentTypes(questionnaire.savingTargets).length ===
            0 &&
        !questionnaire.customSavingTargetText?.trim().length
    ) {
        errors.savingTargets = 'Select at least one content type.'
    }
    if (
        questionnaire.goals?.includes('something-else') &&
        !questionnaire.customGoalText?.trim().length
    ) {
        errors.customGoalText = 'Describe your goal with Memex.'
    }

    return {
        isValid: Object.keys(errors).length === 0,
        errors,
    }
}

export function applyOnboardingQuestionnaire(params: {
    path: OnboardingPathDoc
    questionnaire: OnboardingQuestionnaire
    now: string
    extensionInstalled?: boolean
}): OnboardingPathDoc {
    const nextPath = clonePath(params.path)
    nextPath.questionnaire = normalizeQuestionnaire(params.questionnaire)
    setProgressTimestamp(nextPath, 'questionnaire', params.now)
    return nextPath
}

export function completeOnboardingStep(
    path: OnboardingPathDoc,
    stepId: OnboardingStepId,
    now: string,
): OnboardingPathDoc {
    const nextPath = clonePath(path)
    setProgressTimestamp(nextPath, stepId, now)
    markOnboardingCompleteIfFinished(nextPath, now)
    return nextPath
}

/** Ends onboarding at the given step, even if earlier optional steps were left unfinished. */
export function finishOnboarding(
    path: OnboardingPathDoc,
    finalStepId: OnboardingStepId,
    now: string,
): OnboardingPathDoc {
    const nextPath = completeOnboardingStep(path, finalStepId, now)
    if (getProgressTimestamp(nextPath, 'onboarding_complete') == null) {
        setProgressTimestamp(nextPath, 'onboarding_complete', now)
    }
    return nextPath
}

function markOnboardingCompleteIfFinished(
    path: OnboardingPathDoc,
    now: string,
    runtime?: Partial<OnboardingRuntimeContext>,
): void {
    if (
        path.status === 'in_progress' &&
        getCurrentOnboardingStepId(path, runtime) == null
    ) {
        setProgressTimestamp(path, 'onboarding_complete', now)
    }
}

export function getOnboardingJourney(path: unknown): OnboardingJourneyEntry[] {
    const normalizedPath = normalizeOnboardingPath(path)
    const entries: OnboardingJourneyEntry[] = ONBOARDING_STEP_ORDER.flatMap(
        (stepId) => {
            const completedAt = getProgressTimestamp(normalizedPath, stepId)
            return completedAt
                ? [
                      {
                          stepId,
                          title: getOnboardingStepDefinition(stepId).title,
                          completedAt,
                      },
                  ]
                : []
        },
    )
    const onboardingCompletedAt = getProgressTimestamp(
        normalizedPath,
        'onboarding_complete',
    )
    if (onboardingCompletedAt) {
        entries.push({
            stepId: 'onboarding_complete',
            title: 'Onboarding complete',
            completedAt: onboardingCompletedAt,
        })
    }
    const pricingCompletedAt = getProgressTimestamp(normalizedPath, 'pricing')
    if (pricingCompletedAt) {
        entries.push({
            stepId: 'pricing',
            title: 'Pricing',
            completedAt: pricingCompletedAt,
        })
    }

    return entries.sort(
        (left, right) =>
            Date.parse(left.completedAt) - Date.parse(right.completedAt),
    )
}

function getVisibleSubstepOwnerStepIds(params: {
    path: OnboardingPathDoc
    runtime: OnboardingRuntimeContext
}): Map<OnboardingSubstepId, OnboardingStepId> {
    const resolved = resolveOnboardingState(params)
    const substepOwnerStepIds = new Map<OnboardingSubstepId, OnboardingStepId>()

    for (const stepId of resolved.stepOrder) {
        for (const substep of resolved.steps[stepId]?.substeps ?? []) {
            substepOwnerStepIds.set(substep.id, stepId)
        }
    }

    return substepOwnerStepIds
}

export function completeOnboardingSubsteps(params: {
    path: OnboardingPathDoc
    substepIds: OnboardingSubstepId[]
    now: string
    runtime?: Partial<OnboardingRuntimeContext>
}): OnboardingPathDoc {
    const nextPath = clonePath(params.path)
    const runtime = resolveRuntimeContext(params.runtime)
    if (
        nextPath.status !== 'in_progress' ||
        !nextPath.progress[EXTENSION_ONBOARDING_STARTED_PROGRESS_ID] ||
        !nextPath.progress.questionnaire ||
        isOnboardingOverlayHidden(nextPath)
    ) {
        return nextPath
    }
    const visibleSubstepOwnerStepIds = getVisibleSubstepOwnerStepIds({
        path: nextPath,
        runtime,
    })
    if (visibleSubstepOwnerStepIds.size === 0) {
        return nextPath
    }

    const affectedStepIds = new Set<OnboardingStepId>()

    for (const substepId of new Set(params.substepIds)) {
        const ownerStepId = visibleSubstepOwnerStepIds.get(substepId)
        if (!ownerStepId) {
            continue
        }

        setProgressTimestamp(nextPath, substepId, params.now)
        affectedStepIds.add(ownerStepId)
    }

    for (const stepId of affectedStepIds) {
        maybeMarkCompletedCompositeStep({
            path: nextPath,
            runtime,
            stepId,
            now: params.now,
        })
    }

    markOnboardingCompleteIfFinished(nextPath, params.now, runtime)

    return nextPath
}

function getCurrentContentType(
    path: OnboardingPathDoc,
    runtime: OnboardingRuntimeContext,
): OnboardingContentType | null {
    const currentStepId = getCurrentOnboardingStepId(path, runtime)
    return currentStepId == null
        ? null
        : (resolveOnboardingState({ path, runtime }).steps[currentStepId]
              ?.contentType ?? null)
}

export function applyOnboardingContentSavedEvent(params: {
    path: OnboardingPathDoc
    contentType: string
    now: string
    runtime?: Partial<OnboardingRuntimeContext>
}): OnboardingPathDoc {
    const path = normalizeOnboardingPath(params.path)
    const runtime = resolveRuntimeContext(params.runtime)
    const selection = isOnboardingContentType(params.contentType)
        ? getOnboardingContentTypeSelection(params.contentType)
        : null
    if (
        path.status !== 'in_progress' ||
        !path.progress[EXTENSION_ONBOARDING_STARTED_PROGRESS_ID] ||
        !path.progress.questionnaire ||
        isOnboardingOverlayHidden(path) ||
        selection == null ||
        getCurrentContentType(path, runtime) !==
            getOnboardingTutorialContentType(selection)
    ) {
        return path
    }

    return completeOnboardingSubsteps({
        path,
        substepIds: [
            selection === 'image'
                ? 'annotation-web-save-image'
                : selection === 'annotation'
                  ? 'annotation-web-highlight'
                  : getOnboardingContentSaveSubstepId(
                        getOnboardingTutorialContentType(selection),
                    ),
        ],
        now: params.now,
        runtime,
    })
}

export function applyOnboardingActionEvent(params: {
    path: OnboardingPathDoc
    event: OnboardingActionEvent
    now: string
    runtime?: Partial<OnboardingRuntimeContext>
}): OnboardingPathDoc {
    const runtime = resolveRuntimeContext(params.runtime)
    const currentStepId = getCurrentOnboardingStepId(params.path, runtime)
    if (!currentStepId) {
        return normalizeOnboardingPath(params.path)
    }

    const currentContentType = getCurrentContentType(params.path, runtime)

    if (params.event.kind === 'open-search') {
        return currentStepId === 'search'
            ? completeOnboardingSubsteps({
                  path: params.path,
                  substepIds: ['open-search'],
                  now: params.now,
                  runtime,
              })
            : normalizeOnboardingPath(params.path)
    }

    if (params.event.kind === 'save-image') {
        return currentStepId === 'content-web'
            ? completeOnboardingSubsteps({
                  path: params.path,
                  substepIds: ['annotation-web-save-image'],
                  now: params.now,
                  runtime,
              })
            : normalizeOnboardingPath(params.path)
    }

    const targetContentType =
        params.event.url == null
            ? null
            : resolveOnboardingFlowTargetFromUrl(params.event.url)

    if (targetContentType == null || targetContentType !== currentContentType) {
        return normalizeOnboardingPath(params.path)
    }

    if (params.event.kind === 'save-page') {
        const substepId = getOnboardingContentSaveSubstepId(targetContentType)

        return completeOnboardingSubsteps({
            path: params.path,
            substepIds: [substepId],
            now: params.now,
            runtime,
        })
    }

    if (params.event.kind === 'tag-page' && targetContentType === 'web') {
        return completeOnboardingSubsteps({
            path: params.path,
            substepIds: ['tag-page-web'],
            now: params.now,
            runtime,
        })
    }

    return normalizeOnboardingPath(params.path)
}

export function applyOnboardingAnnotationEvent(params: {
    path: OnboardingPathDoc
    event: OnboardingAnnotationEvent
    now: string
    runtime?: Partial<OnboardingRuntimeContext>
}): OnboardingPathDoc {
    const runtime = resolveRuntimeContext(params.runtime)
    const currentStepId = getCurrentOnboardingStepId(params.path, runtime)
    if (!currentStepId) {
        return normalizeOnboardingPath(params.path)
    }

    if (params.event.kind === 'page-highlight') {
        return currentStepId === 'content-web' &&
            resolveOnboardingFlowTargetFromUrl(params.event.url) === 'web'
            ? completeOnboardingSubsteps({
                  path: params.path,
                  substepIds: ['annotation-web-highlight'],
                  now: params.now,
                  runtime,
              })
            : normalizeOnboardingPath(params.path)
    }

    if (params.event.kind === 'image-saved') {
        return currentStepId === 'content-web'
            ? completeOnboardingSubsteps({
                  path: params.path,
                  substepIds: ['annotation-web-save-image'],
                  now: params.now,
                  runtime,
              })
            : normalizeOnboardingPath(params.path)
    }

    if (params.event.kind === 'youtube-note') {
        if (currentStepId !== 'content-youtube') {
            return normalizeOnboardingPath(params.path)
        }

        const substepId =
            params.event.selectorType === 'video_screenshot'
                ? 'snapshot-note'
                : params.event.endTime == null
                  ? 'timestamp-note'
                  : 'range-note'

        return completeOnboardingSubsteps({
            path: params.path,
            substepIds: [substepId],
            now: params.now,
            runtime,
        })
    }

    if (params.event.kind === 'twitter-interaction') {
        if (
            resolveOnboardingFlowTargetFromUrl(params.event.url) !== 'twitter'
        ) {
            return normalizeOnboardingPath(params.path)
        }

        const substepId =
            params.event.interaction === 'save'
                ? 'save-tweet'
                : params.event.interaction === 'like'
                  ? 'like-tweet'
                  : params.event.interaction === 'bookmark'
                    ? 'bookmark-tweet'
                    : 'retweet-tweet'
        const twitterStep = resolveOnboardingState({
            path: params.path,
            runtime,
        }).steps['content-twitter']

        if (
            twitterStep == null ||
            !twitterStep.substeps.some((substep) => substep.id === substepId)
        ) {
            return normalizeOnboardingPath(params.path)
        }

        return completeOnboardingSubsteps({
            path: params.path,
            substepIds: [substepId],
            now: params.now,
            runtime,
        })
    }

    return normalizeOnboardingPath(params.path)
}

export function applyOnboardingSummarizeEvent(params: {
    path: OnboardingPathDoc
    event: OnboardingSummarizeEvent
    now: string
    runtime?: Partial<OnboardingRuntimeContext>
}): OnboardingPathDoc {
    if (params.event.kind !== 'summarize-thread-started') {
        return normalizeOnboardingPath(params.path)
    }

    const runtime = resolveRuntimeContext(params.runtime)
    const currentStepId = getCurrentOnboardingStepId(params.path, runtime)
    if (!currentStepId) {
        return normalizeOnboardingPath(params.path)
    }

    const substepId =
        params.event.target === 'web'
            ? 'summarize-web'
            : params.event.target === 'youtube'
              ? 'summarize-youtube'
              : params.event.target === 'twitter'
                ? 'summarize-twitter-video'
                : null

    if (
        substepId == null ||
        currentStepId !== `content-${params.event.target}`
    ) {
        return normalizeOnboardingPath(params.path)
    }

    return completeOnboardingSubsteps({
        path: params.path,
        substepIds: [substepId],
        now: params.now,
        runtime,
    })
}

export function applyOnboardingOfferAction(params: {
    path: OnboardingPathDoc
    entitlements: UsageEntitlement
    userId: string
    now: string
    action: 'dismiss' | 'checkout-start' | 'checkout-success'
}): {
    path: OnboardingPathDoc
    entitlements: UsageEntitlement
} {
    const nextPath = clonePath(params.path)

    return {
        path: nextPath,
        entitlements: params.entitlements,
    }
}

export function syncOnboardingExtensionState(params: {
    path: OnboardingPathDoc
    extensionInstalled: boolean
    now: string
}): OnboardingPathDoc {
    return normalizeOnboardingPath(params.path)
}

export function getVisibleOnboardingOverlay(
    path: OnboardingPathDoc,
    runtime?: Partial<OnboardingRuntimeContext>,
): {
    activeStepId: OnboardingStepId
    currentStepId: OnboardingStepId
    completedStepIds: OnboardingSubstepId[]
} | null {
    if (isOnboardingOverlayHidden(path)) {
        return null
    }

    const resolved = resolveOnboardingState({ path, runtime })
    const currentStepId = resolved.currentStepId
    if (!currentStepId) {
        return null
    }

    const step = resolved.steps[currentStepId]
    if (step == null || (step.kind !== 'content' && step.kind !== 'search')) {
        return null
    }

    return {
        activeStepId: currentStepId,
        currentStepId,
        completedStepIds: step.substeps
            .filter((substep) => substep.status === 'completed')
            .map((substep) => substep.id),
    }
}

export function hideOnboardingOverlay(
    path: OnboardingPathDoc,
    now: string,
): OnboardingPathDoc {
    const nextPath = clonePath(path)

    if (nextPath.status !== 'in_progress') {
        return nextPath
    }

    setProgressTimestamp(nextPath, ONBOARDING_OVERLAY_PAUSED_PROGRESS_ID, now)

    return nextPath
}

export function resumeOnboarding(path: OnboardingPathDoc): OnboardingPathDoc {
    const nextPath = clonePath(path)

    delete nextPath.progress[ONBOARDING_OVERLAY_PAUSED_PROGRESS_ID]

    return nextPath
}

export function setCurrentOnboardingStep(
    path: OnboardingPathDoc,
    _stepId: OnboardingStepId,
): OnboardingPathDoc {
    return normalizeOnboardingPath(path)
}

export function markOnboardingStepViewed(
    path: OnboardingPathDoc,
    _stepId: OnboardingStepId,
    _now: string,
): OnboardingPathDoc {
    return normalizeOnboardingPath(path)
}

export function markDesktopInstallWarningSeen(
    path: OnboardingPathDoc,
    _now: string,
): OnboardingPathDoc {
    return normalizeOnboardingPath(path)
}

export function skipDesktopInstallStep(
    path: OnboardingPathDoc,
    now: string,
): OnboardingPathDoc {
    return completeOnboardingStep(path, 'desktop-install-extension', now)
}

export function getInPageOnboardingStepCopy(stepId: OnboardingStepId | null) {
    return getInPageOnboardingStepCopyFromDefinitions(stepId)
}

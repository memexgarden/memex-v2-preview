import type { OnboardingRuntimeContext } from '@app/common/features/onboarding/types'
import type { UserDoc } from '@app/common/features/users/types'
import { EXTENSION_ONBOARDING_QUERY_PARAM } from '@app/common/features/onboarding/constants'
import { normalizeOnboardingPath } from '@app/common/features/onboarding/utils'
import { isKindleImportAuthIntent } from '@/features/kindle-import-routing/auth-intent'
import { withPostAuthNextPath } from './post-auth-path'
const POST_AUTH_USER_REFRESH_ATTEMPTS = 5
const POST_AUTH_USER_REFRESH_DELAY_MS = 150
export interface PostAuthRoutingAuth {
    getCurrentUser(): Promise<UserDoc | null>
    refreshCurrentUser?(): Promise<UserDoc | null>
}
function isUpgradeTarget(target: string): boolean {
    const parsedTarget = new URL(target, 'https://memex.garden')
    const pathname = parsedTarget.pathname.replace(/\/+$/, '')
    return (
        pathname === '/checkout' ||
        (pathname === '/dashboard' &&
            parsedTarget.searchParams.get('pricing') === '1')
    )
}
function isDashboardKindleImportTarget(target: string): boolean {
    try {
        const parsedTarget = new URL(target, 'https://memex.garden')
        return (
            parsedTarget.pathname === '/dashboard' &&
            isKindleImportAuthIntent(parsedTarget.search)
        )
    } catch {
        return false
    }
}
function isOnboardingNavigationTarget(params: {
    target: string
    onboardingTarget: string
}): boolean {
    try {
        const target = new URL(params.target, 'https://memex.garden')
        const onboardingTarget = new URL(
            params.onboardingTarget,
            'https://memex.garden',
        )
        return target.pathname === onboardingTarget.pathname
    } catch {
        return (
            params.target.split(/[?#]/, 1)[0] ===
            params.onboardingTarget.split(/[?#]/, 1)[0]
        )
    }
}
function isExtensionOnboardingTarget(target: string): boolean {
    try {
        return (
            new URL(target, 'https://memex.garden').searchParams.get(
                EXTENSION_ONBOARDING_QUERY_PARAM,
            ) === '1'
        )
    } catch {
        return false
    }
}
export async function resolvePostAuthUser(params: {
    auth: PostAuthRoutingAuth
    expectOnboardingPath?: boolean
}): Promise<UserDoc | null> {
    let latestUser: UserDoc | null = null
    for (
        let attempt = 0;
        attempt < POST_AUTH_USER_REFRESH_ATTEMPTS;
        attempt += 1
    ) {
        latestUser =
            (typeof params.auth.refreshCurrentUser === 'function'
                ? await params.auth.refreshCurrentUser()
                : await params.auth.getCurrentUser()) ?? null
        if (
            !params.expectOnboardingPath ||
            latestUser?.onboardingPath != null
        ) {
            return latestUser
        }
        if (
            typeof window === 'undefined' ||
            attempt === POST_AUTH_USER_REFRESH_ATTEMPTS - 1
        ) {
            break
        }
        await new Promise<void>((resolve) => {
            window.setTimeout(resolve, POST_AUTH_USER_REFRESH_DELAY_MS)
        })
    }
    return latestUser
}
export function resolvePostAuthTarget(params: {
    user: UserDoc | null
    requestedTarget: string
    onboardingTarget: string
    onboardingRuntime: OnboardingRuntimeContext
    dashboardTarget: string
    isNewUser?: boolean
}): string {
    if (isUpgradeTarget(params.requestedTarget)) {
        return params.requestedTarget
    }
    if (isDashboardKindleImportTarget(params.requestedTarget)) {
        return params.requestedTarget
    }
    const onboardingPath =
        params.user?.onboardingPath != null
            ? normalizeOnboardingPath(params.user.onboardingPath)
            : null
    const onboardingTarget =
        isExtensionOnboardingTarget(params.requestedTarget) &&
        isOnboardingNavigationTarget({
            target: params.requestedTarget,
            onboardingTarget: params.onboardingTarget,
        })
            ? params.requestedTarget
            : params.onboardingTarget
    const requestsOnboardingOrDashboard =
        params.requestedTarget === params.dashboardTarget ||
        isOnboardingNavigationTarget({
            target: params.requestedTarget,
            onboardingTarget: params.onboardingTarget,
        })
    // An account still in onboarding finishes it first, then goes to the
    // requested page: onboarding reads it from `next`.
    const onboardingTargetKeepingNext = requestsOnboardingOrDashboard
        ? onboardingTarget
        : withPostAuthNextPath(onboardingTarget, params.requestedTarget)
    if (
        !params.isNewUser &&
        isExtensionOnboardingTarget(onboardingTarget) &&
        onboardingPath?.status === 'in_progress' &&
        onboardingPath.progress.onboarding_complete == null
    ) {
        return onboardingTargetKeepingNext
    }
    if (
        !params.isNewUser &&
        params.onboardingRuntime.platform === 'desktop' &&
        !params.onboardingRuntime.extensionInstalled
    ) {
        return params.dashboardTarget
    }
    if (!params.isNewUser) {
        return isOnboardingNavigationTarget({
            target: params.requestedTarget,
            onboardingTarget: params.onboardingTarget,
        })
            ? params.dashboardTarget
            : params.requestedTarget
    }
    if (params.isNewUser && onboardingPath == null) {
        return onboardingTargetKeepingNext
    }
    if (onboardingPath != null) {
        const onboardingCompleted =
            onboardingPath.progress.onboarding_complete != null
        const questionnaireCompleted =
            onboardingPath.progress.questionnaire != null || onboardingCompleted
        const isMobileQuestionnaireCompleted =
            params.onboardingRuntime.platform === 'mobile' &&
            questionnaireCompleted
        const isMobileCompletionMarker =
            params.onboardingRuntime.platform === 'mobile' &&
            onboardingCompleted
        const shouldUseDashboardForCompletedOnboarding =
            onboardingPath.status !== 'in_progress' ||
            isMobileCompletionMarker ||
            onboardingCompleted
        if (params.isNewUser && shouldUseDashboardForCompletedOnboarding) {
            return requestsOnboardingOrDashboard
                ? params.dashboardTarget
                : params.requestedTarget
        }
        if (
            (isMobileQuestionnaireCompleted ||
                shouldUseDashboardForCompletedOnboarding) &&
            isOnboardingNavigationTarget({
                target: params.requestedTarget,
                onboardingTarget: params.onboardingTarget,
            })
        ) {
            return params.dashboardTarget
        }
        if (!questionnaireCompleted) {
            return onboardingTargetKeepingNext
        }
        if (
            params.user != null &&
            onboardingPath.status === 'in_progress' &&
            !isMobileQuestionnaireCompleted
        ) {
            return onboardingTargetKeepingNext
        }
    }
    return params.requestedTarget
}

import type { NavigateFunction } from 'react-router-dom'
import { Effect } from 'effect'
import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type { OptionsContextType } from '@/options-script/types'
import type { UserDoc } from '@app/common/features/users/types'
import type { AuthSuccessPayload } from '@/features/auth/ui/logic'
import { isDemoUserId } from '@app/common/features/demo-mode/types'
import { hasMemexExtensionInjection } from '@/features/auth/utils/has-extension-injection'
import { getNativeHostEnvironment } from '@/features/ui-environment/host-environment'
import { isDashboardRootTarget } from '@/features/dashboard/utils/is-forced-mobile-dashboard'
import {
    buildObsidianProtocolCallbackUrl,
    OBSIDIAN_SIGN_IN_QUERY_PARAM,
} from '@/features/obsidian/sidebar-iframe-bridge'
import {
    resolvePostAuthTarget,
    resolvePostAuthUser,
} from '@/features/auth/utils/post-auth-routing'
import {
    getLandingDemoConversionExpectedUserId,
    setLandingDemoConversionUserId,
} from '@/features/demo-mode/config'
import { websiteSessionBackground } from './website-session'
import { getMemexWebRuntimeConfig } from '@/setup/api-url'
import {
    HOSTED_MEMEX_PUBLIC_ORIGIN,
    MEMEX_ADMIN_SETTINGS_PATH,
} from '@app/common/features/self-hosting/endpoints'
import {
    SIGN_IN_LINK_INVALID_CODE,
    SIGN_IN_LINK_MODE,
    SIGN_IN_LINK_TOKEN_PARAM,
} from '@app/common/features/auth/sign-in-link'
import { InstanceAuthRequestError } from '@/features/auth/services/instance-api'
import type { SignInLinkServiceInterface } from './features/auth/services/sign-in-link-service'

export type AuthPageRouteLogicInputs = {
    auth: OptionsContextType['bgModules']['auth']
    globalLogic: Pick<
        OptionsContextType['globalLogic'],
        | 'clearWebsiteAuthentication'
        | 'completeWebsiteAuthentication'
        | 'markAuthReady'
    >
    navigate: NavigateFunction
    search: string
    postAuthTarget: string
    onboardingPath: string
    dashboardPostAuthTarget: string
    previewTwitterHandle: string | null
    isAuthRelay: boolean
    isOAuthAuthorizeFlow: boolean
    isObsidianBrowserAuthFlow: boolean
    isLandingDemoSignupConversion: boolean
}

type AuthPageRouteLogicState = {
    completeAuthState: TaskState
    completeAuthError: string | null
    isNavigatingAfterAuth: boolean
    signInLinkState: TaskState
    signInLinkError: string | null
    /** The page opened with a one-time sign-in link that is not exchanged yet. */
    isSigningInWithLink: boolean
}

type AuthPageRouteLogicDeps = {
    bgModules: Pick<OptionsContextType['bgModules'], 'errorHandling'>
    services: { signInLink: SignInLinkServiceInterface }
    initialInputs: AuthPageRouteLogicInputs
}

const SIGN_IN_LINK_FAILED_MESSAGE =
    'This sign-in link could not be used. Sign in again below.'

function readSignInLinkToken(): string | null {
    if (typeof window === 'undefined') return null
    const { search, hash } = window.location
    if (new URLSearchParams(search).get('mode') !== SIGN_IN_LINK_MODE) {
        return null
    }
    return (
        new URLSearchParams(hash.slice(1)).get(SIGN_IN_LINK_TOKEN_PARAM) || null
    )
}

function isAbsoluteNavigationTarget(path: string): boolean {
    return /^https?:\/\//.test(path)
}

export function isCompletingAuth(state: AuthPageRouteLogicState): boolean {
    return (
        state.completeAuthState === 'running' ||
        state.isNavigatingAfterAuth ||
        state.isSigningInWithLink
    )
}

/**
 * Completes sign-in on the auth route: claims a previewed twitter account,
 * resolves the user and the post-auth target, then navigates. Also clears a
 * persisted demo session while the page is idle.
 */
export class AuthPageRouteLogic extends Logic<
    AuthPageRouteLogicDeps,
    AuthPageRouteLogicState
> {
    private isReady = false
    private demoSessionRunId = 0

    constructor(deps: AuthPageRouteLogicDeps) {
        super({
            deps,
            initialState: {
                completeAuthState: 'pristine',
                completeAuthError: null,
                isNavigatingAfterAuth: false,
                signInLinkState: 'pristine',
                signInLinkError: null,
                isSigningInWithLink: readSignInLinkToken() !== null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.isReady = true
        const signInLinkToken = readSignInLinkToken()
        if (signInLinkToken) {
            // The token is a credential: it leaves the address bar and the
            // browser history before it is used.
            window.history.replaceState(
                window.history.state,
                '',
                window.location.pathname + window.location.search,
            )
            void this.signInWithLink(signInLinkToken)
            return
        }
        this.clearPersistedDemoAuthSession()
    }

    /** Exchanges a one-time sign-in link for a session, then completes sign-in like any other. */
    private signInWithLink(token: string): Promise<void> {
        // The link works once: an exchange that has started finishes and signs
        // in also when the page goes away.
        return this.executeTask('signInLink', () =>
            Effect.gen({ self: this }, function* () {
                const session =
                    yield* this.deps.services.signInLink.exchange(token)
                const { isNewUser } = yield* Effect.tryPromise({
                    try: () => this.currentInputs.auth.loginWithToken(session),
                    catch: (error) => error,
                })
                if (this.signal.aborted) return
                yield* Effect.tryPromise({
                    try: () => this.handleAuthSuccess({ isNewUser }),
                    catch: (error) => error,
                })
            }).pipe(
                Effect.tapError((error) =>
                    Effect.sync(() => this.reportSignInLinkFailure(error)),
                ),
                Effect.ensuring(
                    Effect.sync(() =>
                        this.setState({ isSigningInWithLink: false }),
                    ),
                ),
                Effect.uninterruptible,
            ),
        )
    }

    private reportSignInLinkFailure(error: unknown): void {
        const isInvalidLink =
            error instanceof InstanceAuthRequestError &&
            error.code === SIGN_IN_LINK_INVALID_CODE
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'Sign in with a one-time sign-in link',
                errorClass: isInvalidLink ? 'yellow' : 'red',
            },
        })
        // The auth page shows error_description from its URL.
        if (this.signal.aborted) return
        const message = isInvalidLink
            ? error.message
            : SIGN_IN_LINK_FAILED_MESSAGE
        this.currentInputs.navigate(
            `/auth?error_description=${encodeURIComponent(message)}`,
            { replace: true },
        )
    }

    protected onInputsChange(previous: AuthPageRouteLogicInputs): void {
        if (!this.isReady) {
            return
        }
        const inputs = this.currentInputs
        if (
            previous.auth !== inputs.auth ||
            previous.globalLogic !== inputs.globalLogic
        ) {
            this.clearPersistedDemoAuthSession()
        }
    }

    handleAuthSuccess = async (params?: AuthSuccessPayload): Promise<void> => {
        const signal = this.signal
        // Completing auth stops a running demo-session check.
        this.demoSessionRunId += 1
        await this.executeTask('completeAuth', async () => {
            try {
                await this.completeAuthentication(params)
            } catch (error) {
                this.setState({ isNavigatingAfterAuth: false })
                console.error('Failed to complete auth transition', error)
                throw error
            }
        })
        if (!signal.aborted && !isCompletingAuth(this.state)) {
            this.clearPersistedDemoAuthSession()
        }
    }

    private markAuthNavigation(): void {
        this.setState({ isNavigatingAfterAuth: true })
    }

    private async completeAuthentication(
        params?: AuthSuccessPayload,
    ): Promise<void> {
        const signal = this.signal
        const {
            auth,
            globalLogic,
            navigate,
            search,
            postAuthTarget,
            onboardingPath,
            dashboardPostAuthTarget,
            previewTwitterHandle,
            isAuthRelay,
            isOAuthAuthorizeFlow,
            isObsidianBrowserAuthFlow,
            isLandingDemoSignupConversion,
        } = this.currentInputs
        if (isObsidianBrowserAuthFlow) {
            const session = await auth.refreshIdToken()
            if (signal.aborted) return

            this.markAuthNavigation()
            window.location.assign(
                buildObsidianProtocolCallbackUrl({
                    accessToken: session.accessToken,
                    refreshToken: session.refreshToken,
                    signInId: new URLSearchParams(search).get(
                        OBSIDIAN_SIGN_IN_QUERY_PARAM,
                    ),
                }),
            )
            return
        }
        let resolvedPostAuthTarget = postAuthTarget
        let didClaimPreviewTwitterAccount = false
        const shouldNavigateAfterSuccess = !isAuthRelay && !isOAuthAuthorizeFlow
        if (previewTwitterHandle) {
            const claimResult = await auth.claimTwitterBotAccount({
                expectedTwitterHandle: previewTwitterHandle,
            })
            if (claimResult.reason === 'handle-mismatch') {
                await auth.storeTwitterClaimDashboardNotice({
                    kind: 'handle-mismatch',
                    expectedTwitterHandle: previewTwitterHandle,
                    authenticatedTwitterHandle:
                        claimResult.twitterHandle ?? null,
                })
                resolvedPostAuthTarget = params?.isNewUser
                    ? onboardingPath
                    : dashboardPostAuthTarget
            } else if (claimResult.claimed) {
                didClaimPreviewTwitterAccount = true
            }
        }
        let currentUserResult = params?.user ?? null
        if (currentUserResult == null || didClaimPreviewTwitterAccount) {
            currentUserResult = await resolvePostAuthUser({
                auth,
                expectOnboardingPath: params?.isNewUser === true,
            })
        }
        if (!currentUserResult) {
            throw new Error(
                'Authenticated user profile could not be loaded after sign-in',
            )
        }
        if (isLandingDemoSignupConversion) {
            const expectedUserId =
                getLandingDemoConversionExpectedUserId(search)
            const currentAuthUser = await auth.getCurrentAuthUser()
            if (
                expectedUserId &&
                currentAuthUser?.uid === expectedUserId &&
                !currentAuthUser.isAnonymous
            ) {
                currentUserResult =
                    await auth.startLandingDemoConversionOnboarding({
                        expectedUserId,
                    })
                resolvedPostAuthTarget = onboardingPath
                setLandingDemoConversionUserId(null)
            }
        }
        const instance = getMemexWebRuntimeConfig()
        const isInstanceNavigationTarget =
            instance != null &&
            instance.publicOrigin !== HOSTED_MEMEX_PUBLIC_ORIGIN &&
            (resolvedPostAuthTarget === '/get-started' ||
                resolvedPostAuthTarget === MEMEX_ADMIN_SETTINGS_PATH)
        if (!isInstanceNavigationTarget)
            resolvedPostAuthTarget = resolvePostAuthTarget({
                user: currentUserResult,
                requestedTarget: resolvedPostAuthTarget,
                onboardingTarget: onboardingPath,
                onboardingRuntime: {
                    platform:
                        typeof window !== 'undefined' &&
                        getNativeHostEnvironment(window)?.presentation ===
                            'touch'
                            ? 'mobile'
                            : 'desktop',
                    extensionInstalled: hasMemexExtensionInjection(),
                },
                dashboardTarget: dashboardPostAuthTarget,
                isNewUser: params?.isNewUser,
            })
        if (didClaimPreviewTwitterAccount) {
            await auth.storeTwitterClaimDashboardNotice({
                kind: 'claimed',
                displayName: currentUserResult?.name ?? null,
            })
        }
        if (signal.aborted) return

        globalLogic.completeWebsiteAuthentication(
            currentUserResult as UserDoc,
            currentUserResult.entitlements ?? null,
        )
        if (!shouldNavigateAfterSuccess) {
            globalLogic.markAuthReady()
            return
        }
        if (
            typeof window !== 'undefined' &&
            isAbsoluteNavigationTarget(resolvedPostAuthTarget)
        ) {
            this.markAuthNavigation()
            window.location.assign(resolvedPostAuthTarget)
            return
        }
        if (
            typeof window !== 'undefined' &&
            isDashboardRootTarget(resolvedPostAuthTarget)
        ) {
            websiteSessionBackground.markDashboardAuthRedirectPending()
        }
        this.markAuthNavigation()
        navigate(resolvedPostAuthTarget, {
            replace: true,
        })
    }

    /** Signs out a persisted demo user, unless sign-in is being completed. */
    private clearPersistedDemoAuthSession(): void {
        this.demoSessionRunId += 1
        const runId = this.demoSessionRunId
        const { auth, globalLogic } = this.currentInputs
        if (
            isCompletingAuth(this.state) ||
            typeof auth.getCurrentAuthUser !== 'function' ||
            typeof auth.signOut !== 'function'
        ) {
            return
        }
        const isCurrent = () =>
            runId === this.demoSessionRunId && !this.signal.aborted
        void (async () => {
            const currentAuthUser = await auth.getCurrentAuthUser()
            if (!isCurrent() || !isDemoUserId(currentAuthUser?.uid)) {
                return
            }
            await auth.signOut()
            if (!isCurrent()) {
                return
            }
            globalLogic.clearWebsiteAuthentication()
        })().catch((error) => {
            console.error('Failed to clear persisted demo auth session', error)
        })
    }
}

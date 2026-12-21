import {
    notifyHostedOAuthOpener,
    type HostedOAuthTokenMessage,
} from '@/features/auth/ui/hosted-oauth-popup'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { UserDoc } from '@app/common/features/users/types'
import type { OptionsContextType } from '@/options-script/types'
import { hasMemexExtensionInjection } from '@/features/auth/utils/has-extension-injection'
import { getDashboardAuthSyncConfig } from '../app/auth-sync-config'
import {
    buildPostAuthFallbackPath,
    extractTwitterPreviewHandleFromPostAuthPath,
    getPostAuthPath,
    isRetainReaderNotesPostAuthFlow,
} from '@/features/auth/utils/post-auth-path'
import { getNewUserOnboardingUrl } from '@/features/auth/utils/new-user-onboarding-url'
import {
    resolvePostAuthTarget,
    resolvePostAuthUser,
} from '@/features/auth/utils/post-auth-routing'
import { applyOAuthRelayProviderToken } from '@/features/auth/utils/oauth-relay-provider-token'
import { getNativeHostEnvironment } from '@/features/ui-environment/host-environment'

export type RetainReaderNotesProfileStepState = {
    returnPath: string
}

export interface AuthEntryLogicDependencies extends Omit<
    OptionsContextType,
    'globalState'
> {
    globalLogic: OptionsContextType['globalLogic']
    browserWindow: Window
}

export interface AuthEntryLogicState {
    completeAuthState: TaskState
    completeAuthError: string | null
    authRelayState: TaskState
    authRelayError: string | null
    retainReaderNotesProfileStep: RetainReaderNotesProfileStepState | null
}

export class AuthEntryLogic extends Logic<
    Pick<
        AuthEntryLogicDependencies,
        'browserWindow' | 'services' | 'bgModules' | 'storage' | 'globalLogic'
    > & {
        initialInputs: Omit<
            AuthEntryLogicDependencies,
            | 'browserWindow'
            | 'services'
            | 'bgModules'
            | 'storage'
            | 'globalLogic'
        >
    },
    AuthEntryLogicState
> {
    constructor(
        deps: Pick<
            AuthEntryLogicDependencies,
            | 'browserWindow'
            | 'services'
            | 'bgModules'
            | 'storage'
            | 'globalLogic'
        > & {
            initialInputs: Omit<
                AuthEntryLogicDependencies,
                | 'browserWindow'
                | 'services'
                | 'bgModules'
                | 'storage'
                | 'globalLogic'
            >
        },
    ) {
        super({
            deps,
            initialState: {
                completeAuthState: 'pristine',
                completeAuthError: null,
                authRelayState: 'pristine',
                authRelayError: null,
                retainReaderNotesProfileStep: null,
            },
        })
    }

    get authSyncConfig() {
        return this.authSyncConfigFor(!!this.deps.globalLogic.state.user)
    }

    private authSyncConfigFor(hasUser: boolean) {
        return getDashboardAuthSyncConfig({
            search: this.deps.browserWindow.location.search,
            pathname: this.deps.browserWindow.location.pathname,
            hasUser,
        })
    }

    /** `hasUser` comes from the caller so render can pass a subscribed value. */
    isAuthRelayPage(hasUser: boolean): boolean {
        const config = this.authSyncConfigFor(hasUser)
        return config.mode === 'auth' && config.requestId != null
    }

    protected async onInitialize(): Promise<void> {
        const config = this.authSyncConfig
        if (!config.shouldHandleAuthRelay) {
            return
        }

        const signal = this.signal
        await this.executeTask('authRelay', async () => {
            try {
                const session = await this.deps.bgModules.auth.refreshIdToken()
                if (signal.aborted) return

                const message: HostedOAuthTokenMessage = {
                    type: 'MEMEX_AUTH_TOKEN',
                    requestId: config.requestId!,
                    session: applyOAuthRelayProviderToken(
                        session,
                        config.requestId!,
                    ),
                }
                notifyHostedOAuthOpener(this.deps.browserWindow, message)
                this.deps.browserWindow.close()
            } catch (error) {
                console.error('Auth relay failed', error)
                throw error
            }
        })
    }

    handleAuthSuccess = (params?: { isNewUser?: boolean }): void => {
        void this.completeAuthTransition(params)
    }

    private async completeAuthTransition(params?: {
        isNewUser?: boolean
    }): Promise<void> {
        const signal = this.signal
        await this.executeTask('completeAuth', async () => {
            try {
                const { browserWindow, bgModules, globalLogic } = this.deps
                const fallbackDashboardPath = buildPostAuthFallbackPath(
                    browserWindow.location.search,
                )
                const postAuthPath = getPostAuthPath({
                    search: browserWindow.location.search,
                    fallbackPath: fallbackDashboardPath,
                })
                const isRetainReaderNotesFlow = isRetainReaderNotesPostAuthFlow(
                    browserWindow.location.search,
                )
                const previewTwitterHandle = !params?.isNewUser
                    ? extractTwitterPreviewHandleFromPostAuthPath(postAuthPath)
                    : null
                let nextPath = postAuthPath
                let didClaimPreviewTwitterAccount = false

                if (previewTwitterHandle) {
                    const claimResult =
                        await bgModules.auth.claimTwitterBotAccount({
                            expectedTwitterHandle: previewTwitterHandle,
                        })
                    if (claimResult.reason === 'handle-mismatch') {
                        await bgModules.auth.storeTwitterClaimDashboardNotice({
                            kind: 'handle-mismatch',
                            expectedTwitterHandle: previewTwitterHandle,
                            authenticatedTwitterHandle:
                                claimResult.twitterHandle ?? null,
                        })
                        nextPath = fallbackDashboardPath
                    } else if (claimResult.claimed) {
                        didClaimPreviewTwitterAccount = true
                    }
                }

                const currentUser = await resolvePostAuthUser({
                    auth: bgModules.auth,
                    expectOnboardingPath: params?.isNewUser === true,
                })
                if (didClaimPreviewTwitterAccount) {
                    await bgModules.auth.storeTwitterClaimDashboardNotice({
                        kind: 'claimed',
                        displayName: currentUser?.name ?? null,
                    })
                }
                if (signal.aborted) return

                const nextTarget = isRetainReaderNotesFlow
                    ? nextPath
                    : resolvePostAuthTarget({
                          user: currentUser,
                          requestedTarget: nextPath,
                          onboardingTarget: getNewUserOnboardingUrl(
                              browserWindow.location.search,
                          ),
                          onboardingRuntime: {
                              platform:
                                  getNativeHostEnvironment(browserWindow)
                                      ?.presentation === 'touch'
                                      ? 'mobile'
                                      : 'desktop',
                              extensionInstalled: hasMemexExtensionInjection(),
                          },
                          dashboardTarget: fallbackDashboardPath,
                          isNewUser: params?.isNewUser,
                      })

                if (!this.isAuthRelayPage(!!globalLogic.state.user)) {
                    if (
                        isRetainReaderNotesFlow &&
                        currentUser != null &&
                        !currentUser.name?.trim()
                    ) {
                        globalLogic.setCurrentUser(currentUser as UserDoc)
                        this.setState({
                            retainReaderNotesProfileStep: {
                                returnPath: nextTarget,
                            },
                        })
                        return
                    }
                    browserWindow.location.replace(nextTarget)
                    return
                }

                if (currentUser) {
                    globalLogic.setCurrentUser(currentUser as UserDoc)
                }
                globalLogic.markAuthReady()
            } catch (error) {
                console.error('Failed to complete auth transition', error)
                throw error
            }
        })
    }
}

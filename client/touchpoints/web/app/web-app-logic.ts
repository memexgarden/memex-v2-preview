import {
    notifyHostedOAuthOpener,
    type HostedOAuthTokenMessage,
} from '@/features/auth/ui/hosted-oauth-popup'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { hasMemexExtensionInjection } from '@/features/auth/utils/has-extension-injection'
import type { UserDoc } from '@app/common/features/users/types'
import { getNativeHostEnvironment } from '@/features/ui-environment/host-environment'
import { getNewUserOnboardingUrl } from '@/features/auth/utils/new-user-onboarding-url'
import {
    resolvePostAuthTarget,
    resolvePostAuthUser,
} from '@/features/auth/utils/post-auth-routing'
import { applyOAuthRelayProviderToken } from '@/features/auth/utils/oauth-relay-provider-token'
import type { Props } from './index'

interface WebAppLogicInputs extends Props {
    currentUser: UserDoc | null
    authMode: string | null
    requestId: string | null
    shouldHandleAuthRelay: boolean
    browserWindow: Window
}

export type WebAppLogicDependencies = Pick<
    WebAppLogicInputs,
    'browserWindow' | 'services' | 'globalLogic' | 'bgModules' | 'storage'
>
export type WebAppLogicProps = Omit<
    WebAppLogicInputs,
    keyof WebAppLogicDependencies
>

export interface WebAppLogicState {
    completeAuthState: TaskState
    completeAuthError: string | null
}

export class WebAppLogic extends Logic<
    WebAppLogicDependencies & { initialInputs: WebAppLogicProps },
    WebAppLogicState
> {
    constructor(
        deps: WebAppLogicDependencies & { initialInputs: WebAppLogicProps },
    ) {
        super({
            deps,
            initialState: {
                completeAuthState: 'pristine',
                completeAuthError: null,
            },
        })
    }

    private ready = false

    protected onInputsChange(previous: WebAppLogicProps): void {
        const inputs = this.currentInputs
        if (
            previous.currentUser !== inputs.currentUser ||
            previous.authMode !== inputs.authMode ||
            previous.shouldHandleAuthRelay !== inputs.shouldHandleAuthRelay ||
            previous.requestId !== inputs.requestId
        ) {
            void this.applyAuthRelay()
        }
    }

    private async applyAuthRelay(): Promise<void> {
        if (!this.ready || this.signal.aborted) return
        if (this.currentInputs.shouldHandleAuthRelay) {
            await this.handleAuthRelay(this.currentInputs.currentUser).catch(
                (error) => {
                    console.error('Auth relay failed', error)
                },
            )
        }
    }

    protected async onInitialize(): Promise<void> {
        this.ready = true
        await this.applyAuthRelay()
    }

    completeAuth = async (params?: { isNewUser?: boolean }): Promise<void> => {
        const signal = this.signal
        await this.executeTask('completeAuth', async () => {
            try {
                const currentUser = await resolvePostAuthUser({
                    auth: this.deps.bgModules.auth,
                    expectOnboardingPath: params?.isNewUser === true,
                })
                if (signal.aborted) return

                if (this.currentInputs.authMode !== 'auth') {
                    this.deps.browserWindow.location.replace(
                        resolvePostAuthTarget({
                            user: currentUser,
                            requestedTarget: getCurrentDashboardPostAuthTarget(
                                this.deps.browserWindow.location,
                            ),
                            onboardingTarget: getNewUserOnboardingUrl(
                                this.deps.browserWindow.location.search,
                            ),
                            onboardingRuntime: {
                                platform:
                                    getNativeHostEnvironment(
                                        this.deps.browserWindow,
                                    )?.presentation === 'touch'
                                        ? 'mobile'
                                        : 'desktop',
                                extensionInstalled:
                                    hasMemexExtensionInjection(),
                            },
                            dashboardTarget: '/dashboard',
                            isNewUser: params?.isNewUser,
                        }),
                    )
                    return
                }

                if (currentUser) {
                    this.deps.globalLogic.acceptAuthenticatedUser(currentUser)
                }
                this.deps.globalLogic.markAuthReady()
            } catch (error) {
                console.error('Failed to complete auth transition', error)
                throw error
            }
        })
    }

    private async handleAuthRelay(user: UserDoc | null): Promise<void> {
        if (
            !user ||
            this.currentInputs.authMode !== 'auth' ||
            !this.currentInputs.requestId
        ) {
            return
        }

        const signal = this.signal
        const session = await this.deps.bgModules.auth.refreshIdToken()
        if (signal.aborted) return

        const message: HostedOAuthTokenMessage = {
            type: 'MEMEX_AUTH_TOKEN',
            requestId: this.currentInputs.requestId,
            session: applyOAuthRelayProviderToken(
                session,
                this.currentInputs.requestId,
            ),
        }

        notifyHostedOAuthOpener(this.deps.browserWindow, message)

        const timeout = this.deps.browserWindow.setTimeout(() => {
            this.deps.browserWindow.close()
        }, 1000)
        this.registerCleanup(() =>
            this.deps.browserWindow.clearTimeout(timeout),
        )
    }
}

function getCurrentDashboardPostAuthTarget(location: Location): string {
    if (!location.pathname.startsWith('/dashboard')) {
        return '/dashboard'
    }

    return `${location.pathname}${location.search}${location.hash}`
}

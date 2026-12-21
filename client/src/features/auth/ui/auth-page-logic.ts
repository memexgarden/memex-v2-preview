import type { AuthPageProps as CommonAuthPageProps } from '@/features/auth/ui'
import type { OAuthProviderId } from '@app/common/features/auth/services/types'
import { type SupportedMobileOAuthProvider } from '@/features/auth/ui/mobile-oauth-bridge'
import type { AuthPageRuntimeConfig } from './runtime'
import { Logic } from '@app/common/features/core/logic/logic'
import { toastManager } from '@/features/core/ui/coss/toast'
import type { AuthSuccessPayload } from '@/features/auth/ui/logic'
import { withConnectInstanceApproval } from './connect-instance-sign-in'
import { getOAuthScopesForProvider } from '@/features/auth/services/oauth-scopes'
import { getOAuthOptions } from './oauth-callback-options'
import { isEmulator } from '@/utils/env'
import type { UIThemePreference } from '@/utils/ui-theme-bootstrap'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { isLocalMemexWebRuntime } from '@/utils/memex-url-utils'
import { hasMemexExtensionInjection } from '@/features/auth/utils/has-extension-injection'
import {
    MOBILE_OAUTH_REQUEST_MESSAGE_TYPE,
    MOBILE_OAUTH_RESUME_MESSAGE_TYPE,
    MOBILE_OAUTH_RESULT_EVENT_TYPE,
    type MobileOAuthBridgeResult,
} from '@/features/auth/ui/mobile-oauth-bridge'
import { MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE } from '@/features/auth/ui/mobile-auth-session-bridge'
import {
    getClientPublicEndpoints,
    getMemexWebRuntimeConfig,
} from '@/setup/api-url'
import {
    isTrustedHostedOAuthTokenMessage,
    replaceHostedOAuthPopup,
} from '@/features/auth/ui/hosted-oauth-popup'
import {
    getAuthPageRuntimeConfig,
    readBrowserParams,
    resolveMobileOAuthCallbackUrl,
} from './runtime'
import { resolveMobileOAuthResult } from './mobile-oauth-result'
import { ChatgptLoginService } from '../services/chatgpt-login'
import { ClaudeLoginService } from '../services/claude-login'
import { GrokLoginService } from '../services/grok-login'
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from '@app/common/features/self-hosting/endpoints'
import { AdminUpdateService } from '@/features/self-hosting/services/admin-update-service'
import type {
    AuthPageLogicDependencies,
    AuthPageLogicState,
    AuthPageRuntimeDependencies,
    PendingMobileOAuthRequest,
} from './auth-page-logic-types'
export type {
    AuthPageLogicDependencies,
    AuthPageLogicState,
} from './auth-page-logic-types'
const HOSTED_OAUTH_POPUP_POLL_INTERVAL_MS = 250
// The provider a hosted popup's own page signs in with, so the auth client of
// that origin stores the sign-in and later takes its callback.
const HOSTED_POPUP_OAUTH_PROVIDER_PARAM = 'startOAuth'

export class AuthPageLogic extends Logic<
    AuthPageRuntimeDependencies,
    AuthPageLogicState
> {
    private pendingMobileOAuthRequest: PendingMobileOAuthRequest | null = null
    private pendingHostedOAuthPopup: Window | null = null
    private readonly selfHostedRuntime = getMemexWebRuntimeConfig()
    private readonly endpoints = getClientPublicEndpoints()
    private readonly subscriptionOAuthProviders = this.selfHostedRuntime
        ? (['chatgpt', 'claude', 'grok'] as const).filter((provider) =>
              this.selfHostedRuntime?.capabilities.oauthProviders?.includes(
                  provider,
              ),
          )
        : this.deps.services.authPageBuildConfig.subscriptionOAuthProviders
    private readonly chatgptLogin = this.subscriptionOAuthProviders.includes(
        'chatgpt',
    )
        ? new ChatgptLoginService(this.endpoints.providerRuntimeUrl)
        : undefined
    private readonly claudeLogin = this.subscriptionOAuthProviders.includes(
        'claude',
    )
        ? new ClaudeLoginService(this.endpoints.providerRuntimeUrl)
        : undefined
    private readonly grokLogin = this.subscriptionOAuthProviders.includes(
        'grok',
    )
        ? new GrokLoginService(this.endpoints.providerRuntimeUrl)
        : undefined
    constructor(deps: AuthPageRuntimeDependencies) {
        super({
            deps,
            initialState: {
                themePreference:
                    deps.themePreference.state.colorThemePreference ?? 'system',
                supportChatState: 'pristine',
                supportChatError: null,
            },
        })
    }
    protected async onInitialize(): Promise<void> {
        this.setupMobileOAuthResultListener()
        this.startHostedPopupOAuth()
        this.registerCleanup(
            this.deps.themePreference.subscribe(() => {
                this.setState({
                    themePreference:
                        this.deps.themePreference.state.colorThemePreference ??
                        'system',
                })
            }),
        )
        if (
            typeof window !== 'undefined' &&
            typeof window.requestAnimationFrame === 'function'
        ) {
            let readyTimer: ReturnType<typeof setTimeout> | null = null
            const frameId = window.requestAnimationFrame(() => {
                readyTimer = setTimeout(() => {
                    readyTimer = null
                    this.currentInputs.uiCapabilities.auth.postAuthWebViewReady()
                }, 0)
            })
            this.registerCleanup(() => {
                window.cancelAnimationFrame(frameId)
                if (readyTimer != null) {
                    clearTimeout(readyTimer)
                    readyTimer = null
                }
            })
        }
    }
    protected async onCleanup(): Promise<void> {
        this.teardownMobileOAuthResultListener()
        this.pendingHostedOAuthPopup?.close()
        this.pendingHostedOAuthPopup = null
    }
    selectThemePreference = (themePreference: UIThemePreference) => {
        void this.deps.themePreference.setPreference(themePreference)
    }
    getAuthPageProps(props = this.currentInputs): CommonAuthPageProps {
        const runtimeConfig = this.getRuntimeConfig(props.uiCapabilities.auth)
        const locationSearch =
            typeof window === 'undefined' ? '' : window.location.search
        const mobileOAuthCallbackUrl =
            resolveMobileOAuthCallbackUrl(locationSearch)
        const hasInstalledExtension =
            runtimeConfig.shouldEnableExtensionPreflight &&
            hasMemexExtensionInjection()
        return {
            logger: this.deps.services.logger,
            authService: withConnectInstanceApproval(
                this.currentInputs.connectInstanceApproval,
                this.getAuthService(runtimeConfig),
            ),
            chatgptLogin: this.chatgptLogin,
            claudeLogin: this.claudeLogin,
            grokLogin: this.grokLogin,
            logoSrc:
                props.logoSrc ??
                this.deps.services.icons.getIconURL('memexLogo'),
            logoShape: props.logoShape,
            title: props.title,
            embedded: props.embedded,
            framed: runtimeConfig.isFramedConnectPage,
            onHelpClick: this.openSupportChat,
            oauthProviders: runtimeConfig.oauthProviders,
            disableSuccessState:
                props.disableSuccessState ||
                runtimeConfig.oauthMode === 'mobile-bridge',
            onSuccess: this.handleSuccess,
            instanceAdminSetup: this.instanceAdminSetup,
            oauthMode: runtimeConfig.oauthMode,
            mobileOAuthBridge:
                runtimeConfig.oauthMode === 'mobile-bridge'
                    ? {
                          requestOAuth: (providerId) =>
                              this.requestMobileOAuth(
                                  providerId,
                                  mobileOAuthCallbackUrl,
                              ),
                      }
                    : undefined,
            preflight: runtimeConfig.shouldEnableExtensionPreflight
                ? {
                      hasInstalledExtension,
                      waitForExtensionSyncIfInstalled: async () => {
                          if (!hasInstalledExtension) {
                              return
                          }
                          await this.deps.bgModules.auth.waitForSync()
                      },
                      subscribeMigrationState: (cb) =>
                          this.deps.bgModules.auth.events.listen((event) => {
                              if (event.type === 'migrationStateChanged') {
                                  cb(event.state)
                              }
                          }),
                      subscribeAuthState: (cb) =>
                          this.deps.bgModules.auth.events.listen((event) => {
                              if (event.type === 'authStateChanged') {
                                  cb(event.hasAuthSession)
                              }
                          }),
                  }
                : undefined,
        }
    }
    /** A self-hosted instance without an admin account asks for that account instead of a sign-in. */
    private readonly instanceAdminSetup: CommonAuthPageProps['instanceAdminSetup'] =
        this.selfHostedRuntime &&
        this.selfHostedRuntime.publicOrigin !== HOSTED_MEMEX_PUBLIC_ORIGIN
            ? this.createInstanceAdminSetup(
                  new AdminUpdateService(),
                  this.selfHostedRuntime.publicOrigin,
              )
            : undefined
    private createInstanceAdminSetup(
        service: AdminUpdateService,
        publicOrigin: string,
    ): NonNullable<CommonAuthPageProps['instanceAdminSetup']> {
        const report = (error: unknown, context: string) => {
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error: this.toError(error),
                options: { context, errorClass: 'yellow' },
            })
        }
        return {
            needsAdmin: async () => {
                try {
                    return (
                        await service.setupState({
                            publicOrigin,
                            signal: this.signal,
                        })
                    ).needsAdmin
                } catch (error) {
                    if (!this.signal.aborted)
                        report(error, 'Load instance setup state')
                    throw error
                }
            },
            createAdmin: async (email, password) => {
                try {
                    await service.createSetupAdmin({
                        publicOrigin,
                        email,
                        password,
                    })
                } catch (error) {
                    report(error, 'Create instance admin account')
                    throw error
                }
            },
        }
    }
    private getRuntimeConfig(
        authCapabilities = this.currentInputs.uiCapabilities.auth,
    ): AuthPageRuntimeConfig {
        return getAuthPageRuntimeConfig({
            ...readBrowserParams(authCapabilities.getNativeHostEnvironment),
            isLocalRuntime: isLocalMemexWebRuntime(),
            isEmulator: isEmulator(this.deps.services.runtimeConfig),
            isSelfHostedRuntime: Boolean(this.selfHostedRuntime),
            subscriptionOAuthProviders: this.subscriptionOAuthProviders,
            instanceOAuthProviders:
                this.selfHostedRuntime?.capabilities.oauthProviders,
        })
    }
    private getAuthService(
        runtimeConfig: AuthPageRuntimeConfig,
    ): CommonAuthPageProps['authService'] {
        return {
            authWithEmailAndPassword: async (email, password, method) => {
                const auth = this.deps.bgModules.auth
                const currentUser = await auth.getCurrentAuthUser()
                const user =
                    method === 'signup' && currentUser?.isAnonymous
                        ? await auth.convertAnonymousUserWithEmailAndPassword(
                              email,
                              password,
                          )
                        : await auth.authWithEmailAndPassword(
                              email,
                              password,
                              method,
                          )
                await this.syncMobileAuthSession(runtimeConfig)
                return { isNewUser: user.isNewUser, user }
            },
            sendPasswordResetEmail: (email) =>
                this.deps.bgModules.auth.sendPasswordResetEmail(email),
            updatePassword: (password) =>
                this.deps.bgModules.auth.updatePassword(password),
            fetchSignInMethodsForEmail: (email) =>
                this.deps.bgModules.auth.fetchSignInMethodsForEmail(email),
            signInWithOAuth: (providerId) =>
                this.signInWithOAuth(providerId, runtimeConfig),
            getSubscriptionLoginUrl: (providerId) =>
                this.getSubscriptionLoginUrl(providerId, runtimeConfig),
            getCurrentUser: () => this.deps.bgModules.auth.getCurrentAuthUser(),
        }
    }
    /**
     * The authorize URL for a ChatGPT, Claude or Grok login, so the page can
     * run its redirects in a frame instead of navigating. Null where the
     * hosted popup handles the login.
     */
    private getSubscriptionLoginUrl = async (
        providerId: OAuthProviderId,
        runtimeConfig: AuthPageRuntimeConfig,
    ): Promise<string | null> => {
        // The frame can only read the hash when the login returns to this origin.
        if (
            runtimeConfig.shouldUseHostedPopup ||
            !this.deps.services.authPageBuildConfig.isWebApp
        ) {
            return null
        }
        const currentAuthUser =
            await this.deps.bgModules.auth.getCurrentAuthUser()
        const oauthOptions = {
            ...getOAuthOptions({
                providerId,
                authUrl: this.endpoints.authUrl,
                requestedRedirect: this.currentInputs.oauthRedirectTo,
                isWebApp: this.deps.services.authPageBuildConfig.isWebApp,
            }),
            skipBrowserRedirect: true,
        }
        const result = currentAuthUser?.isAnonymous
            ? await this.deps.bgModules.auth.linkOAuthIdentity(
                  providerId,
                  oauthOptions,
              )
            : await this.deps.bgModules.auth.requestOAuth(
                  providerId,
                  oauthOptions,
              )
        if (!result?.url) {
            throw new Error('Could not start the sign-in. Please try again.')
        }
        return result.url
    }
    private signInWithOAuth = async (
        providerId: OAuthProviderId,
        runtimeConfig: AuthPageRuntimeConfig,
    ): Promise<AuthSuccessPayload | undefined> => {
        const currentAuthUser =
            await this.deps.bgModules.auth.getCurrentAuthUser()
        const oauthOptions = getOAuthOptions({
            providerId,
            authUrl: this.endpoints.authUrl,
            requestedRedirect: this.currentInputs.oauthRedirectTo,
            isWebApp: this.deps.services.authPageBuildConfig.isWebApp,
        })
        const result = runtimeConfig.shouldUseHostedPopup
            ? await this.requestHostedPopupOAuth(providerId)
            : currentAuthUser?.isAnonymous
              ? await this.deps.bgModules.auth.linkOAuthIdentity(
                    providerId,
                    oauthOptions,
                )
              : await this.deps.bgModules.auth.requestOAuth(
                    providerId,
                    oauthOptions,
                )
        return result && 'isNewUser' in result
            ? {
                  isNewUser: result.isNewUser,
              }
            : undefined
    }
    /**
     * In a hosted popup opened by `requestHostedPopupOAuth`, starts the
     * requested provider sign-in from this page. A signed-in user is relayed
     * to the opener as it is, without a new sign-in.
     */
    private startHostedPopupOAuth(): void {
        if (typeof window === 'undefined' || !window.opener) return
        const url = new URL(window.location.href)
        const providerId = url.searchParams.get(
            HOSTED_POPUP_OAUTH_PROVIDER_PARAM,
        ) as OAuthProviderId | null
        if (
            !providerId ||
            url.searchParams.get('mode') !== 'auth' ||
            !url.searchParams.get('requestId')
        ) {
            return
        }
        // The sign-in returns to this page without the start request.
        url.searchParams.delete(HOSTED_POPUP_OAUTH_PROVIDER_PARAM)
        window.history.replaceState(window.history.state, '', url.href)
        const runtimeConfig = this.getRuntimeConfig()
        if (
            runtimeConfig.shouldUseHostedPopup ||
            runtimeConfig.oauthMode !== 'redirect' ||
            !runtimeConfig.oauthProviders.includes(
                providerId as (typeof runtimeConfig.oauthProviders)[number],
            )
        ) {
            return
        }
        void (async () => {
            const currentUser =
                await this.deps.bgModules.auth.getCurrentAuthUser()
            if (
                this.signal.aborted ||
                (currentUser && !currentUser.isAnonymous)
            )
                return
            await this.signInWithOAuth(providerId, runtimeConfig)
        })().catch((cause: unknown) => {
            if (this.signal.aborted) return
            const error = this.toError(cause)
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'Start hosted popup sign-in',
                    errorClass: 'yellow',
                },
            })
            url.searchParams.set('error_description', error.message)
            window.location.replace(url.href)
        })
    }
    private requestHostedPopupOAuth = async (
        providerId: OAuthProviderId,
    ): Promise<AuthSuccessPayload> => {
        const requestId = generateUUID()
        const url = new URL(this.endpoints.authUrl)
        url.searchParams.set('mode', 'auth')
        url.searchParams.set('requestId', requestId)
        // The popup's page starts the sign-in on the hosted origin, whose
        // auth client then recognises the callback.
        url.searchParams.set(HOSTED_POPUP_OAUTH_PROVIDER_PARAM, providerId)
        const popupUrl = url.href
        const popup = window.open(
            popupUrl,
            'memex-auth',
            'popup,width=520,height=720',
        )
        if (!popup) {
            throw new Error('Failed to open OAuth popup window')
        }
        this.pendingHostedOAuthPopup = replaceHostedOAuthPopup({
            current: this.pendingHostedOAuthPopup,
            next: popup,
        })
        const hostedOrigin = this.endpoints.publicOrigin
        return new Promise<AuthSuccessPayload>((resolve, reject) => {
            let pollId: number | null = null
            const cleanup = () => {
                window.removeEventListener('message', handleMessage)
                if (pollId != null) {
                    window.clearInterval(pollId)
                }
                if (this.pendingHostedOAuthPopup === popup) {
                    this.pendingHostedOAuthPopup = null
                }
            }
            const fail = (error: Error) => {
                cleanup()
                reject(error)
            }
            const handleMessage = (event: MessageEvent) => {
                if (
                    !isTrustedHostedOAuthTokenMessage({
                        origin: event.origin,
                        source: event.source,
                        data: event.data,
                        expectedOrigin: hostedOrigin,
                        expectedSource: popup,
                        expectedRequestId: requestId,
                    })
                ) {
                    return
                }
                cleanup()
                void this.deps.bgModules.auth
                    .loginWithToken(event.data.session)
                    .then((result) => {
                        popup.close()
                        resolve(result)
                    })
                    .catch((error) => {
                        reject(this.toError(error))
                    })
            }
            window.addEventListener('message', handleMessage)
            pollId = window.setInterval(() => {
                if (!popup.closed) {
                    return
                }
                fail(new Error('OAuth popup closed before login completed'))
            }, HOSTED_OAUTH_POPUP_POLL_INTERVAL_MS)
        })
    }
    private requestMobileOAuth = async (
        providerId: OAuthProviderId,
        returnUrl: string,
    ): Promise<AuthSuccessPayload> => {
        if (
            providerId !== 'apple' &&
            providerId !== 'google' &&
            providerId !== 'twitter'
        ) {
            throw new Error(`Unsupported mobile OAuth provider: ${providerId}`)
        }
        if (this.pendingMobileOAuthRequest) {
            this.pendingMobileOAuthRequest.reject(
                new Error('OAuth request cancelled'),
            )
        }
        const currentUser = await this.deps.bgModules.auth.getCurrentAuthUser()
        if (this.signal.aborted) throw new Error('Mobile sign-in was cancelled')
        const linkSession = currentUser?.isAnonymous
            ? await this.deps.bgModules.auth.refreshIdToken()
            : undefined
        if (this.signal.aborted) throw new Error('Mobile sign-in was cancelled')
        const requestId = generateUUID()
        return new Promise<AuthSuccessPayload>((resolve, reject) => {
            this.pendingMobileOAuthRequest = {
                requestId,
                providerId,
                resolve,
                reject,
            }
            const payload = JSON.stringify({
                type: MOBILE_OAUTH_REQUEST_MESSAGE_TYPE,
                provider: providerId,
                requestId,
                returnUrl,
                linkAccessToken: linkSession?.accessToken,
                scopes: getOAuthScopesForProvider(providerId),
            })
            void this.deps.services.nativeAuthBridge
                // oxlint-disable-next-line unicorn/require-post-message-target-origin -- NativeAuthBridgeService.postMessage wraps ReactNativeWebView and takes no targetOrigin
                .postMessage(payload)
                .catch((error) => {
                    if (
                        this.pendingMobileOAuthRequest?.requestId !== requestId
                    ) {
                        return
                    }
                    this.pendingMobileOAuthRequest = null
                    reject(this.toError(error))
                })
        })
    }
    private setupMobileOAuthResultListener(): void {
        this.teardownMobileOAuthResultListener()
        if (
            this.getRuntimeConfig().oauthMode !== 'mobile-bridge' ||
            typeof window === 'undefined'
        ) {
            return
        }
        window.addEventListener(
            MOBILE_OAUTH_RESULT_EVENT_TYPE,
            this.handleMobileOAuthResult as EventListener,
            {
                signal: this.signal,
            },
        )
        if (
            new URLSearchParams(window.location.search).get(
                'resumeNativeOAuth',
            ) === '1'
        ) {
            const payload = JSON.stringify({
                type: MOBILE_OAUTH_RESUME_MESSAGE_TYPE,
            })
            void this.deps.services.nativeAuthBridge
                // oxlint-disable-next-line unicorn/require-post-message-target-origin -- NativeAuthBridgeService.postMessage wraps ReactNativeWebView and takes no targetOrigin
                .postMessage(payload)
                .catch(this.handleResumedOAuthFailure)
        }
    }
    private teardownMobileOAuthResultListener(): void {
        if (typeof window !== 'undefined') {
            window.removeEventListener(
                MOBILE_OAUTH_RESULT_EVENT_TYPE,
                this.handleMobileOAuthResult as EventListener,
            )
        }
        if (this.pendingMobileOAuthRequest) {
            this.pendingMobileOAuthRequest.reject(
                new Error('Mobile OAuth request cancelled'),
            )
            this.pendingMobileOAuthRequest = null
        }
    }
    private handleMobileOAuthResult = (event: Event): void => {
        const detail = (event as CustomEvent<MobileOAuthBridgeResult>).detail
        if (
            detail?.resumed &&
            detail.requestId === '' &&
            new URLSearchParams(window.location.search).get(
                'resumeNativeOAuth',
            ) === '1'
        ) {
            const url = new URL(window.location.href)
            url.searchParams.delete('resumeNativeOAuth')
            window.history.replaceState(window.history.state, '', url.href)
            if (detail.challenge) {
                url.searchParams.set(
                    'error_description',
                    'Two-factor verification is required to sign in to this account.',
                )
                window.location.replace(url.href)
                return
            }
            void (async () => {
                const result = await resolveMobileOAuthResult({
                    detail,
                    auth: this.deps.bgModules.auth,
                })
                if (this.signal.aborted) return
                await this.syncMobileAuthSession(this.getRuntimeConfig())
                if (this.signal.aborted) return
                this.handleSuccess({ isNewUser: result.isNewUser })
            })().catch(this.handleResumedOAuthFailure)
            return
        }
        const pendingRequest = this.pendingMobileOAuthRequest
        if (
            !detail ||
            !pendingRequest ||
            (detail.requestId !== pendingRequest.requestId &&
                !(
                    detail.requestId.length === 0 &&
                    detail.provider === pendingRequest.providerId &&
                    detail.session
                ))
        ) {
            return
        }
        this.pendingMobileOAuthRequest = null
        void (async () => {
            const result = await resolveMobileOAuthResult({
                detail,
                auth: this.deps.bgModules.auth,
            })
            await this.syncMobileAuthSession(this.getRuntimeConfig())
            pendingRequest.resolve({
                isNewUser: result.isNewUser,
            })
        })().catch((error) => {
            pendingRequest.reject(this.toError(error))
        })
    }
    private handleResumedOAuthFailure = (cause: unknown): void => {
        if (this.signal.aborted) return
        const error = this.toError(cause)
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: { context: 'Resume mobile sign-in', errorClass: 'yellow' },
        })
        const url = new URL(window.location.href)
        url.searchParams.delete('resumeNativeOAuth')
        url.searchParams.set(
            'error_description',
            'Sign-in could not be completed. Please sign in again.',
        )
        window.location.replace(url.href)
    }
    private syncMobileAuthSession = async (
        runtimeConfig: AuthPageRuntimeConfig,
    ): Promise<void> => {
        if (runtimeConfig.oauthMode !== 'mobile-bridge') {
            return
        }
        const session = await this.deps.bgModules.auth.refreshIdToken()
        const payload = JSON.stringify({
            type: MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE,
            session,
        })
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- NativeAuthBridgeService.postMessage wraps ReactNativeWebView and takes no targetOrigin
        await this.deps.services.nativeAuthBridge.postMessage(payload)
    }
    private openSupportChat = async (anchor: Element): Promise<void> => {
        let failure:
            | {
                  error: unknown
              }
            | undefined
        await this.executeTask('supportChat', async () => {
            try {
                await this.currentInputs.uiCapabilities.supportChat.openSupportChat(
                    {
                        getCurrentUser: () =>
                            this.deps.bgModules.auth.getCurrentUser(),
                        anchor,
                    },
                )
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'Failed to open help chat',
                        errorClass: 'yellow',
                    },
                })
                if (!this.signal.aborted) {
                    toastManager.add({
                        type: 'error',
                        title: 'Could not open support chat',
                    })
                }
                failure = { error }
                throw error
            }
        })
        if (failure) throw failure.error
    }
    private handleSuccess = (params?: AuthSuccessPayload): void => {
        this.currentInputs.onSuccess?.(params)
    }
    private toError(error: unknown): Error {
        return error instanceof Error ? error : new Error(String(error))
    }
}

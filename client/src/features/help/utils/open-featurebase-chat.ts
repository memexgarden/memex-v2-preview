import { Effect } from 'effect'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { FeaturebaseConfig } from '@/features/help/featurebase-sdk'
import { getFeaturebaseHelpUrl } from './featurebase-url'
import { scheduleFeaturebaseOverlayLayerRefresh } from './featurebase-overlay-layer'

export type FeaturebaseUser = {
    id?: string
    email?: string
    featurebaseJwtToken?: string | null
}

export const FEATUREBASE_SUPPORT_CHAT_UNAVAILABLE_EVENT =
    'memex:featurebase-support-chat-unavailable'

export const FEATUREBASE_SUPPORT_CHAT_VISIBILITY_EVENT =
    'memex:featurebase-support-chat-visibility'

export type FeaturebaseSupportChatVisibilityDetail = {
    isOpen: boolean
}

export type FeaturebaseSupportChatUnavailableDetail = {
    helpCenterUrl: string
}

type WindowWithFeaturebase = Window & {
    Featurebase?: {
        (
            command: string,
            config?: FeaturebaseConfig | string,
            callback?: (
                error: Error | null,
                result?: { success?: boolean; message?: string },
            ) => void,
        ): void
        q?: Array<
            [
                string,
                (FeaturebaseConfig | string)?,
                ((
                    error: Error | null,
                    result?: { success?: boolean; message?: string },
                ) => void)?,
            ]
        >
    }
}

export type FeaturebaseSupportChatAction = (
    params?: FeaturebaseSupportChatParams,
) => Promise<void>

type FeaturebaseSupportChatParams = {
    getCurrentUser?: () => Promise<FeaturebaseUser | null>
    fallbackToHelpDesk?: boolean
    sdkReadyTimeoutMs?: number
    /** The control that opened the chat; the messenger opens beside it. */
    anchor?: Element | null
}

const FEATUREBASE_APP_ID = '6408b5f20150ae0863d81dd8'
const FEATUREBASE_SDK_ID = 'featurebase-sdk'
const FEATUREBASE_SDK_SRC = 'https://do.featurebase.app/js/sdk.js'
let isFeaturebaseMessengerOpen = false
let hasFeaturebaseVisibilityListeners = false
let hasFeaturebaseScriptLoadFailed = false

function getFeaturebaseTheme(): FeaturebaseConfig['theme'] {
    if (
        typeof window === 'undefined' ||
        typeof window.matchMedia !== 'function'
    ) {
        return 'light'
    }

    return window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
}

/** Featurebase places the messenger this far above its bottom offset, to leave room for its launcher. */
const FEATUREBASE_MESSENGER_LAUNCHER_SPACE = 64
const FEATUREBASE_MESSENGER_ANCHOR_GAP = 8

/**
 * Places the messenger beside the control that opened it: on the side with
 * more room, and bottom-aligned with the control when it sits in the lower
 * half of the viewport.
 */
function getFeaturebaseMessengerPlacement(
    anchor: Element,
): Pick<
    FeaturebaseConfig,
    'alignment' | 'horizontalPadding' | 'verticalPadding'
> {
    const rect = anchor.getBoundingClientRect()
    const opensRightOfAnchor =
        rect.left + rect.width / 2 < window.innerWidth / 2
    const placement: Pick<
        FeaturebaseConfig,
        'alignment' | 'horizontalPadding'
    > = opensRightOfAnchor
        ? {
              alignment: 'left',
              horizontalPadding: rect.right + FEATUREBASE_MESSENGER_ANCHOR_GAP,
          }
        : {
              alignment: 'right',
              horizontalPadding:
                  window.innerWidth -
                  rect.left +
                  FEATUREBASE_MESSENGER_ANCHOR_GAP,
          }
    if (rect.bottom < window.innerHeight / 2) {
        return placement
    }
    return {
        ...placement,
        verticalPadding:
            window.innerHeight -
            rect.bottom -
            FEATUREBASE_MESSENGER_LAUNCHER_SPACE,
    }
}

function getFeaturebaseConfig(
    user: FeaturebaseUser | null,
    anchor: Element | null,
): FeaturebaseConfig {
    return {
        ...(anchor ? getFeaturebaseMessengerPlacement(anchor) : {}),
        appId: FEATUREBASE_APP_ID,
        theme: getFeaturebaseTheme(),
        language: 'en',
        hideDefaultLauncher: true,
        subscribedToChangelog: true,
        ...(user?.id ? { userId: user.id } : {}),
        ...(user?.email ? { email: user.email } : {}),
        ...(user?.featurebaseJwtToken
            ? { featurebaseJwt: user.featurebaseJwtToken }
            : {}),
    }
}

function observeFeaturebaseScriptLoad(script: HTMLScriptElement): void {
    script.addEventListener(
        'error',
        () => {
            hasFeaturebaseScriptLoadFailed = true
        },
        { once: true },
    )
}

export function ensureFeaturebaseScriptLoaded(
    priority: 'auto' | 'low' = 'auto',
): void {
    const existingScript = document.getElementById(FEATUREBASE_SDK_ID)
    if (existingScript instanceof HTMLScriptElement) {
        if (!hasFeaturebaseScriptLoadFailed) {
            observeFeaturebaseScriptLoad(existingScript)
            return
        }

        existingScript.remove()
        hasFeaturebaseScriptLoadFailed = false
    }

    const script = document.createElement('script')
    script.id = FEATUREBASE_SDK_ID
    script.src = FEATUREBASE_SDK_SRC
    script.async = true
    script.fetchPriority = priority
    observeFeaturebaseScriptLoad(script)
    document.body.appendChild(script)
}

function waitForAbort(signal: AbortSignal): Effect.Effect<void> {
    return Effect.callback<void>((resume) => {
        if (signal.aborted) {
            resume(Effect.void)
            return
        }
        const onAbort = () => resume(Effect.void)
        signal.addEventListener('abort', onAbort, { once: true })
        return Effect.sync(() => signal.removeEventListener('abort', onAbort))
    })
}

function raceWithAbort<A, E>(
    effect: Effect.Effect<A, E>,
    signal: AbortSignal | undefined,
    abortedValue: A,
): Effect.Effect<A, E> {
    if (!signal) {
        return effect
    }
    return Effect.raceFirst(
        effect,
        Effect.as(waitForAbort(signal), abortedValue),
    )
}

function waitForFeaturebaseEffect(
    timeoutMs = 2000,
    intervalMs = 100,
    signal?: AbortSignal,
): Effect.Effect<boolean> {
    return Effect.gen(function* () {
        const start = Date.now()
        while (Date.now() - start < timeoutMs) {
            if (signal?.aborted || hasFeaturebaseScriptLoadFailed) {
                return false
            }

            const win = window as WindowWithFeaturebase
            if (typeof win.Featurebase === 'function') {
                return true
            }

            yield* raceWithAbort(Effect.sleep(intervalMs), signal, undefined)
        }

        return false
    })
}

function bootFeaturebaseMessengerEffect({
    featurebase,
    featurebaseConfig,
    logger,
    timeoutMs = 5000,
}: {
    featurebase: NonNullable<WindowWithFeaturebase['Featurebase']>
    featurebaseConfig: FeaturebaseConfig
    logger: LoggerServiceInterface
    timeoutMs?: number
}): Effect.Effect<boolean> {
    return Effect.callback<boolean>((resume) => {
        let hasSettled = false

        const timeout = window.setTimeout(() => {
            if (hasSettled) {
                return
            }

            hasSettled = true
            resume(Effect.succeed(false))
        }, timeoutMs)

        featurebase('boot', featurebaseConfig, (error) => {
            if (hasSettled) {
                return
            }

            hasSettled = true
            window.clearTimeout(timeout)

            if (error) {
                logger.error('Failed to boot Featurebase messenger', { error })
                resume(Effect.succeed(false))
                return
            }

            scheduleFeaturebaseOverlayLayerRefresh()
            resume(Effect.succeed(true))
        })

        return Effect.sync(() => {
            hasSettled = true
            window.clearTimeout(timeout)
        })
    })
}

function setFeaturebaseMessengerOpen(isOpen: boolean): void {
    if (isFeaturebaseMessengerOpen === isOpen) {
        return
    }

    isFeaturebaseMessengerOpen = isOpen
    window.dispatchEvent(
        new CustomEvent<FeaturebaseSupportChatVisibilityDetail>(
            FEATUREBASE_SUPPORT_CHAT_VISIBILITY_EVENT,
            { detail: { isOpen } },
        ),
    )
}

function ensureFeaturebaseVisibilityListeners(
    featurebase: NonNullable<WindowWithFeaturebase['Featurebase']>,
): void {
    if (hasFeaturebaseVisibilityListeners) {
        return
    }

    featurebase('onShow', () => {
        setFeaturebaseMessengerOpen(true)
    })
    featurebase('onHide', () => {
        setFeaturebaseMessengerOpen(false)
    })
    hasFeaturebaseVisibilityListeners = true
}

function runFeaturebaseSupportChatAction(
    featurebase: NonNullable<WindowWithFeaturebase['Featurebase']>,
    action: 'open' | 'toggle',
): void {
    ensureFeaturebaseVisibilityListeners(featurebase)

    if (action === 'toggle' && isFeaturebaseMessengerOpen) {
        setFeaturebaseMessengerOpen(false)
        featurebase('hide')
        return
    }

    setFeaturebaseMessengerOpen(true)
    scheduleFeaturebaseOverlayLayerRefresh()
    featurebase('show')
    scheduleFeaturebaseOverlayLayerRefresh()
}

function openFeaturebaseHelpDeskFallback(helpCenterUrl: string): void {
    window.open(helpCenterUrl, '_blank', 'noopener,noreferrer')
}

function prepareFeaturebaseSupportChatActionEffect(
    logger: LoggerServiceInterface,
    params?: Pick<
        FeaturebaseSupportChatParams,
        'getCurrentUser' | 'sdkReadyTimeoutMs' | 'anchor'
    >,
    priority: 'auto' | 'low' = 'auto',
    signal?: AbortSignal,
): Effect.Effect<
    {
        featurebase: NonNullable<WindowWithFeaturebase['Featurebase']> | null
        helpCenterUrl: string
    },
    unknown
> {
    return Effect.gen(function* () {
        if (typeof window === 'undefined') {
            return {
                featurebase: null,
                helpCenterUrl: getFeaturebaseHelpUrl(),
            }
        }

        const win = window as WindowWithFeaturebase
        const getCurrentUser = params?.getCurrentUser
        const resolvedUser = getCurrentUser
            ? yield* Effect.tryPromise({
                  try: () => getCurrentUser(),
                  catch: (error) => error,
              })
            : null
        const featurebaseConfig = getFeaturebaseConfig(
            resolvedUser,
            params?.anchor ?? null,
        )
        const helpCenterUrl = getFeaturebaseHelpUrl({
            jwtToken: resolvedUser?.featurebaseJwtToken?.trim(),
            theme: getFeaturebaseTheme(),
        })

        if (signal?.aborted) {
            return { featurebase: null, helpCenterUrl }
        }

        const featurebase = win.Featurebase
        if (typeof featurebase === 'function') {
            const booted = yield* raceWithAbort(
                bootFeaturebaseMessengerEffect({
                    featurebase,
                    featurebaseConfig,
                    logger,
                }),
                signal,
                false,
            )
            if (signal?.aborted) {
                return { featurebase: null, helpCenterUrl }
            }
            if (booted) {
                return { featurebase, helpCenterUrl }
            }
        }

        ensureFeaturebaseScriptLoaded(priority)
        const isReady = yield* waitForFeaturebaseEffect(
            params?.sdkReadyTimeoutMs ?? 15000,
            100,
            signal,
        )
        if (!isReady || signal?.aborted) {
            return { featurebase: null, helpCenterUrl }
        }

        const refreshedFeaturebase = win.Featurebase
        if (typeof refreshedFeaturebase === 'function') {
            const booted = yield* raceWithAbort(
                bootFeaturebaseMessengerEffect({
                    featurebase: refreshedFeaturebase,
                    featurebaseConfig,
                    logger,
                }),
                signal,
                false,
            )
            if (signal?.aborted) {
                return { featurebase: null, helpCenterUrl }
            }
            if (booted) {
                return { featurebase: refreshedFeaturebase, helpCenterUrl }
            }
        }

        return { featurebase: null, helpCenterUrl }
    })
}

export function notifyFeaturebaseSupportChatUnavailable(
    helpCenterUrl = getFeaturebaseHelpUrl(),
): void {
    window.dispatchEvent(
        new CustomEvent<FeaturebaseSupportChatUnavailableDetail>(
            FEATUREBASE_SUPPORT_CHAT_UNAVAILABLE_EVENT,
            { detail: { helpCenterUrl } },
        ),
    )
}

// Keep anonymous preparation scoped to the landing page. In-app chat boots
// with its own signed-in user and placement.
function prepareLandingSupportChatEffect(
    logger: LoggerServiceInterface,
    signal: AbortSignal,
    background: boolean,
): Effect.Effect<(() => void) | null, unknown> {
    return Effect.gen(function* () {
        const { featurebase } =
            yield* prepareFeaturebaseSupportChatActionEffect(
                logger,
                undefined,
                background ? 'low' : 'auto',
                signal,
            )
        if (signal.aborted) return null
        if (!featurebase) {
            return yield* Effect.fail(
                new Error('Featurebase support chat is not ready'),
            )
        }
        return () => runFeaturebaseSupportChatAction(featurebase, 'toggle')
    })
}

export function prepareLandingSupportChat(
    logger: LoggerServiceInterface,
    signal: AbortSignal,
    background: boolean,
): Promise<(() => void) | null> {
    return Effect.runPromise(
        prepareLandingSupportChatEffect(logger, signal, background),
    )
}

function handleFeaturebaseSupportChatActionEffect(
    logger: LoggerServiceInterface,
    action: 'open' | 'toggle',
    params?: FeaturebaseSupportChatParams,
): Effect.Effect<void, unknown> {
    return Effect.gen(function* () {
        const preparedSupportChat =
            yield* prepareFeaturebaseSupportChatActionEffect(logger, {
                ...params,
                sdkReadyTimeoutMs:
                    params?.sdkReadyTimeoutMs ??
                    (params?.fallbackToHelpDesk === true ? 2000 : undefined),
            })
        const preparedFeaturebase = preparedSupportChat.featurebase
        if (preparedFeaturebase == null) {
            if (params?.fallbackToHelpDesk === true) {
                openFeaturebaseHelpDeskFallback(
                    preparedSupportChat.helpCenterUrl,
                )
                return
            }

            logger.error('Featurebase support chat is not ready')
            notifyFeaturebaseSupportChatUnavailable(
                preparedSupportChat.helpCenterUrl,
            )
            return
        }

        runFeaturebaseSupportChatAction(preparedFeaturebase, action)
    })
}

export function openFeaturebaseSupportChat(
    logger: LoggerServiceInterface,
    params?: FeaturebaseSupportChatParams,
): Promise<void> {
    return Effect.runPromise(
        handleFeaturebaseSupportChatActionEffect(logger, 'open', params),
    )
}

export function toggleFeaturebaseSupportChat(
    logger: LoggerServiceInterface,
    params?: FeaturebaseSupportChatParams,
): Promise<void> {
    return Effect.runPromise(
        handleFeaturebaseSupportChatActionEffect(logger, 'toggle', params),
    )
}

import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { MemexAuthClient } from '@/features/auth/services/memex-auth-client'
import type { ErrorHandlingServiceInterface } from '@/features/error-handling/services/types'
import {
    MEMEX_COMPATIBILITY_STORAGE_KEY,
    MEMEX_SERVER_UPDATE_COMPLETED_STORAGE_KEY,
    MEMEX_SERVER_UPDATE_STORAGE_KEY,
    memexServerUpdateCompletedSchema,
    memexServerUpdateSchema,
    memexStoredCompatibilitySchema,
    type MemexBackendProfile,
    type MemexServerUpdate,
    type MemexServerUpdateCompleted,
    type MemexStoredCompatibility,
} from '@/features/self-hosting/profiles'
import type {
    AdminStatus,
    AdminUpdateServiceInterface,
    ExtensionUpdateServiceInterface,
} from '../services/types'

const POLL_ALARM = 'memex-self-hosting:server-update-poll'
const POLL_INTERVAL_MS = 5_000
const STATUS_INTERVAL_MS = 30_000
const UPDATE_TIMEOUT_MS = 30 * 60 * 1000

export type MemexServerUpdateStatus = {
    /** The active server needs an update before this extension works with it. */
    required: boolean
    /** Whether the signed-in user is an instance admin; null when not asked. */
    isAdmin: boolean | null
    /** Whether the extension has a session; null when not asked. */
    signedIn: boolean | null
    /** The update this extension follows on the active server. */
    update: MemexServerUpdate | null
}

export type MemexServerUpdatePageStatus = MemexServerUpdateStatus & {
    /** A finished update of the active server, reported once. */
    completed: MemexServerUpdateCompleted | null
}

const SETTINGS_PAGE_PATH = 'options.html'

async function readCompleted(): Promise<MemexServerUpdateCompleted | null> {
    const stored = await chrome.storage.local.get(
        MEMEX_SERVER_UPDATE_COMPLETED_STORAGE_KEY,
    )
    const parsed = memexServerUpdateCompletedSchema.safeParse(
        stored[MEMEX_SERVER_UPDATE_COMPLETED_STORAGE_KEY],
    )
    return parsed.success ? parsed.data : null
}

type Dependencies = {
    logger: LoggerServiceInterface
    auth: MemexAuthClient
    adminUpdate: AdminUpdateServiceInterface
    extensionUpdate: ExtensionUpdateServiceInterface
    getActiveProfile: () => Promise<MemexBackendProfile>
    checkCompatibility: (profileId: string) => Promise<MemexStoredCompatibility>
    applyCompatibility: (
        compatibility: MemexStoredCompatibility,
    ) => Promise<void>
    refreshProfileDiscovery: (profileId: string) => Promise<void>
}

let errorHandling: Pick<ErrorHandlingServiceInterface, 'captureError'> | null =
    null

/** The background services start after this runtime, so they attach later. */
export function setServerUpdateErrorHandling(
    value: Pick<ErrorHandlingServiceInterface, 'captureError'>,
): void {
    errorHandling = value
}

function reportError(logger: LoggerServiceInterface, error: unknown): void {
    if (!errorHandling) {
        logger.error('Memex server update failed', { error })
        return
    }
    errorHandling.captureError(error, {
        context: 'self-hosting:server-update',
        errorClass: 'yellow',
    })
}

function lastFailedAt(status: AdminStatus | null): string | null {
    const last = status?.operations?.lastUpdate
    return last?.state === 'failed' && typeof last.failedAt === 'string'
        ? last.failedAt
        : null
}

async function readUpdate(): Promise<MemexServerUpdate | null> {
    const stored = await chrome.storage.local.get(
        MEMEX_SERVER_UPDATE_STORAGE_KEY,
    )
    const parsed = memexServerUpdateSchema.safeParse(
        stored[MEMEX_SERVER_UPDATE_STORAGE_KEY],
    )
    return parsed.success ? parsed.data : null
}

function writeUpdate(update: MemexServerUpdate): Promise<void> {
    return chrome.storage.local.set({
        [MEMEX_SERVER_UPDATE_STORAGE_KEY]:
            memexServerUpdateSchema.parse(update),
    })
}

export async function isServerUpdateRequired(
    profile: MemexBackendProfile,
): Promise<boolean> {
    if (profile.kind !== 'self-hosted') return false
    const stored = await chrome.storage.local.get(
        MEMEX_COMPATIBILITY_STORAGE_KEY,
    )
    const entries = stored[MEMEX_COMPATIBILITY_STORAGE_KEY] as
        | Record<string, unknown>
        | undefined
    const parsed = memexStoredCompatibilitySchema.safeParse(
        entries?.[profile.id],
    )
    return (
        parsed.success &&
        parsed.data.blocked &&
        parsed.data.status === 'server_update_required'
    )
}

/**
 * Requests the server update with the signed-in admin's session and follows
 * it until the server runs a compatible version, then reloads the extension.
 * The followed update lives in extension storage, so a restarted service
 * worker picks it up again.
 */
export function createServerUpdateRuntime(deps: Dependencies) {
    const { adminUpdate, extensionUpdate } = deps
    let pollTimer: ReturnType<typeof setTimeout> | undefined
    let polling = false
    let lastStatusCheckAt = 0
    let lastPollError: string | null = null

    const accessToken = async () =>
        (await deps.auth.getSession())?.access_token ?? null
    const openSettingsPage = () =>
        extensionUpdate.openExtensionPage(`${SETTINGS_PAGE_PATH}#instances`)

    const stop = async () => {
        clearTimeout(pollTimer)
        pollTimer = undefined
        await extensionUpdate.clearAlarm(POLL_ALARM)
    }

    const fail = async (update: MemexServerUpdate, message: string) => {
        await stop()
        await writeUpdate({ ...update, status: 'failed', error: message })
        reportError(deps.logger, new Error(message))
    }

    /** Returns whether to keep polling. */
    const pollOnce = async (): Promise<boolean> => {
        const update = await readUpdate()
        if (!update || update.status !== 'running') return false
        const profile = await deps.getActiveProfile()
        if (profile.id !== update.profileId) {
            // Another server is active now; its update is not ours to follow.
            await stop()
            await chrome.storage.local.remove(MEMEX_SERVER_UPDATE_STORAGE_KEY)
            return false
        }
        if (Date.now() - update.requestedAt > UPDATE_TIMEOUT_MS) {
            await fail(
                update,
                `The server did not finish updating within 30 minutes.${
                    lastPollError ? ` Last error: ${lastPollError}` : ''
                } Check the server's admin page.`,
            )
            return false
        }

        const publicOrigin = profile.discovery.publicOrigin
        const version = await adminUpdate.serverVersion(publicOrigin)
        if (version === update.fromVersion) {
            if (Date.now() - lastStatusCheckAt < STATUS_INTERVAL_MS) return true
            lastStatusCheckAt = Date.now()
            const token = await accessToken()
            if (!token) return true
            const status = await adminUpdate.status({
                publicOrigin,
                accessToken: token,
            })
            const failedAt = lastFailedAt(status)
            if (failedAt && failedAt !== update.previousFailedAt) {
                const error = status?.operations?.lastUpdate?.error
                await fail(
                    update,
                    typeof error === 'string'
                        ? `The server update failed: ${error}`
                        : 'The server update failed.',
                )
                return false
            }
            return true
        }

        const compatibility = await deps.checkCompatibility(update.profileId)
        await deps.applyCompatibility(compatibility)
        if (compatibility.blocked) {
            await fail(
                update,
                `The server now runs ${version}. ${compatibility.message}`,
            )
            return false
        }
        await deps.refreshProfileDiscovery(update.profileId)
        await stop()
        const completed = memexServerUpdateCompletedSchema.parse({
            profileId: update.profileId,
            version,
            completedAt: Date.now(),
            reopenSettings:
                await extensionUpdate.isExtensionPageOpen(SETTINGS_PAGE_PATH),
        })
        await navigator.locks.request(
            MEMEX_SERVER_UPDATE_COMPLETED_STORAGE_KEY,
            () =>
                chrome.storage.local.set({
                    [MEMEX_SERVER_UPDATE_COMPLETED_STORAGE_KEY]: completed,
                }),
        )
        await chrome.storage.local.remove(MEMEX_SERVER_UPDATE_STORAGE_KEY)
        // Reconnect every extension context to the updated server.
        setTimeout(() => extensionUpdate.reload(), 250)
        return false
    }

    const schedule = () => {
        clearTimeout(pollTimer)
        pollTimer = setTimeout(() => void tick(), POLL_INTERVAL_MS)
    }

    const tick = async () => {
        if (polling) return
        polling = true
        try {
            if (await pollOnce()) schedule()
        } catch (error) {
            // The server restarts during an update, so requests fail for a
            // while. The timeout reports the update when it never recovers.
            lastPollError =
                error instanceof Error ? error.message : String(error)
            schedule()
        } finally {
            polling = false
        }
    }

    const follow = async () => {
        // The alarm wakes a stopped service worker, which resumes here.
        await extensionUpdate.createAlarm({
            name: POLL_ALARM,
            periodInMinutes: 0.5,
        })
        schedule()
    }

    extensionUpdate.onAlarm((name) => {
        if (name === POLL_ALARM) void tick()
    })
    void readUpdate()
        .then((update) => (update?.status === 'running' ? follow() : undefined))
        .catch((error) => reportError(deps.logger, error))
    // The reload after an update closed the settings page; reopen it there
    // so the admin sees that the update finished.
    const reopenSettings = async () => {
        const profile = await deps.getActiveProfile()
        await navigator.locks.request(
            MEMEX_SERVER_UPDATE_COMPLETED_STORAGE_KEY,
            async () => {
                const completed = await readCompleted()
                if (
                    !completed?.reopenSettings ||
                    completed.profileId !== profile.id
                )
                    return
                await chrome.storage.local.set({
                    [MEMEX_SERVER_UPDATE_COMPLETED_STORAGE_KEY]: {
                        ...completed,
                        reopenSettings: false,
                    },
                })
                await openSettingsPage()
            },
        )
    }
    void reopenSettings().catch((error) => reportError(deps.logger, error))

    const statusForProfile = async (
        profile: MemexBackendProfile,
    ): Promise<MemexServerUpdateStatus> => {
        const stored = await readUpdate()
        const update = stored?.profileId === profile.id ? stored : null
        const required = await isServerUpdateRequired(profile)
        // A running update shows its progress to everyone, so it skips
        // the admin check while the page polls.
        if ((!required && !update) || update?.status === 'running') {
            return { required, isAdmin: null, signedIn: null, update }
        }
        const token = await accessToken()
        const isAdmin = token
            ? (await adminUpdate.status({
                  publicOrigin: profile.discovery.publicOrigin,
                  accessToken: token,
              })) != null
            : false
        return { required, isAdmin, signedIn: token != null, update }
    }

    return {
        /** For the in-page notice: whether an update is needed and allowed. */
        async status(): Promise<MemexServerUpdateStatus> {
            return statusForProfile(await deps.getActiveProfile())
        },

        /** For the settings page; reports a finished update once. */
        async pageStatus(): Promise<MemexServerUpdatePageStatus> {
            const profile = await deps.getActiveProfile()
            const current = await statusForProfile(profile)
            const completed = await navigator.locks.request(
                MEMEX_SERVER_UPDATE_COMPLETED_STORAGE_KEY,
                async () => {
                    const record = await readCompleted()
                    if (record?.profileId !== profile.id) return null
                    await chrome.storage.local.remove(
                        MEMEX_SERVER_UPDATE_COMPLETED_STORAGE_KEY,
                    )
                    return record
                },
            )
            return { ...current, completed }
        },

        openSettingsPage,

        async request(): Promise<MemexServerUpdate> {
            const existing = await readUpdate()
            const profile = await deps.getActiveProfile()
            if (
                existing?.status === 'running' &&
                existing.profileId === profile.id
            ) {
                return existing
            }
            if (profile.kind !== 'self-hosted') {
                throw new Error('Memex Cloud updates itself')
            }
            const token = await accessToken()
            if (!token) {
                throw new Error(
                    'Sign in with an instance admin account to update the server',
                )
            }
            const auth = {
                publicOrigin: profile.discovery.publicOrigin,
                accessToken: token,
            }
            const status = await adminUpdate.status(auth)
            if (!status) {
                throw new Error('This account is not an instance administrator')
            }
            const result = await adminUpdate.requestUpdate(auth)
            const update: MemexServerUpdate = {
                profileId: profile.id,
                fromVersion: result.state.installedVersion,
                requestedAt: Date.now(),
                previousFailedAt: lastFailedAt(status),
                status: 'running',
                error: null,
            }
            await writeUpdate(update)
            lastPollError = null
            lastStatusCheckAt = 0
            await follow()
            return update
        },
    }
}

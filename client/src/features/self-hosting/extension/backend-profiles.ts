import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { MemexAuthClient } from '@/features/auth/services/memex-auth-client'
import {
    cacheConfiguredOrigins,
    hasConfiguredExternalOrigin,
} from './configured-external-origins'
export {
    resolveConfiguredExternalOrigins,
    isConfiguredExternalOriginSync,
} from './configured-external-origins'
import {
    MEMEX_DISCOVERY_SCHEMA_VERSION,
    MEMEX_PROTOCOL_VERSION,
    memexInstanceDiscoverySchema,
    type MemexInstanceDiscovery,
} from '@app/common/features/self-hosting/contracts'
import {
    MEMEX_BACKEND_PROFILE_STORAGE_KEY,
    MEMEX_COMPATIBILITY_STORAGE_KEY,
    MEMEX_PENDING_PAIRING_STORAGE_KEY,
    createMemexBackendProfile,
    memexBackendProfileStoreSchema,
    memexStoredCompatibilitySchema,
    permissionPatternForOrigin,
    type MemexBackendProfile,
    type MemexBackendProfileStore,
    type MemexStoredCompatibility,
} from '@/features/self-hosting/profiles'
import {
    MEMEX_EXTENSION_PAIRING_MESSAGE,
    memexExtensionPairingMessageSchema,
    memexPendingPairingSchema,
} from '@app/common/features/self-hosting/pairing'
import { applyCompatibilitySignal } from './compatibility-signal'
import {
    MEMEX_RUNTIME_CONFIG_GLOBAL,
    createMemexWebRuntimeConfig,
    type GlobalWithMemexWebRuntimeConfig,
} from '@app/common/features/self-hosting/runtime-config'
import {
    HOSTED_MEMEX_PUBLIC_ORIGIN,
    appendMemexEndpointPath,
    normalizeMemexInstanceOriginInput,
    resolveMemexApiUrl,
    resolveMemexPublicEndpoints,
} from '@app/common/features/self-hosting/endpoints'
import { getPublishableKey } from '@/setup/api-url'
import { discoverMemexInstance } from '@app/common/features/self-hosting/discover-instance'
import { compareMemexVersions } from '@app/common/features/self-hosting/version'
import { MEMEX_MIN_SERVER_VERSION } from '@app/common/features/self-hosting/min-server-version'
import { createServerUpdateRuntime } from './server-update'
import type {
    AdminUpdateServiceInterface,
    BackendProfileHttpServiceInterface,
    ExtensionUpdateServiceInterface,
} from '../services/types'
export { setServerUpdateErrorHandling } from './server-update'
import {
    MEMEX_SERVER_UPDATE_NOTICE_MESSAGE,
    type MemexServerUpdateNoticeMessage,
    type MemexServerUpdateNoticeResponse,
} from './server-update-messages'

const HOSTED_INSTANCE_ID = '00000000-0000-4000-8000-000000000001'
const OFFICIAL_EXTENSION_ID = 'jafcdndekgfbdajgmkiogbjackacckdp'
const PAIRING_TTL_MS = 5 * 60 * 1000

type BackendProfileConfig = {
    hostedAppOrigin: string
    hostedWebAppOrigin: string
    bundledWebAppOrigin: string | undefined
    isLocalWebRuntime: boolean
}

let config: BackendProfileConfig

export function configureExtensionBackendProfiles(
    value: BackendProfileConfig,
): void {
    config = value
}

export const MEMEX_BACKEND_PROFILE_COMMAND =
    'MEMEX_BACKEND_PROFILE_COMMAND' as const

export type MemexBackendProfileCommand =
    | { type: typeof MEMEX_BACKEND_PROFILE_COMMAND; action: 'list' }
    | {
          type: typeof MEMEX_BACKEND_PROFILE_COMMAND
          action: 'add'
          origin: string
      }
    | {
          type: typeof MEMEX_BACKEND_PROFILE_COMMAND
          action: 'switch'
          profileId: string
      }
    | {
          type: typeof MEMEX_BACKEND_PROFILE_COMMAND
          action: 'remove'
          profileId: string
      }
    | {
          type: typeof MEMEX_BACKEND_PROFILE_COMMAND
          action: 'begin-pairing'
          profileId: string
      }
    | {
          type: typeof MEMEX_BACKEND_PROFILE_COMMAND
          action: 'check-compatibility'
          profileId?: string
      }
    | {
          type: typeof MEMEX_BACKEND_PROFILE_COMMAND
          action: 'server-update-status'
      }
    | {
          type: typeof MEMEX_BACKEND_PROFILE_COMMAND
          action: 'request-server-update'
      }

/** Only the extension's own pages, never a content script in a web page. */
function isExtensionPageSender(sender: chrome.runtime.MessageSender): boolean {
    if (sender.id !== chrome.runtime.id || !sender.url) return false
    try {
        return (
            new URL(sender.url).origin ===
            new URL(chrome.runtime.getURL('/')).origin
        )
    } catch {
        return false
    }
}

type CompatibilityStore = Record<string, MemexStoredCompatibility>
function chromeStorageGet<T>(key: string): Promise<T | undefined> {
    return chrome.storage.local
        .get(key)
        .then((result) => result[key] as T | undefined)
}

function chromeStorageSet(key: string, value: unknown): Promise<void> {
    return chrome.storage.local.set({ [key]: value })
}

function originsFromDiscovery(discovery: MemexInstanceDiscovery): string[] {
    return Array.from(
        new Set(
            [
                discovery.publicOrigin,
                discovery.appUrl,
                discovery.apiUrl,
                discovery.functionsUrl,
                discovery.providerRuntimeUrl,
                discovery.transcriptionUrl,
                discovery.authUrl,
                discovery.authApiUrl,
                discovery.storageUrl,
                discovery.imagesUrl,
                discovery.mediaUrl,
            ].map((value) => permissionPatternForOrigin(value)),
        ),
    )
}

function createHostedDiscovery(): MemexInstanceDiscovery {
    const endpoints = resolveMemexPublicEndpoints(config.hostedAppOrigin)
    const webAppEndpoints = resolveMemexPublicEndpoints(
        config.hostedWebAppOrigin,
    )
    const realtimeUrl = new URL('/api/v1/realtime', endpoints.publicOrigin)
    realtimeUrl.protocol = realtimeUrl.protocol === 'https:' ? 'wss:' : 'ws:'
    const manifestVersion = chrome.runtime.getManifest().version
    const draft = {
        schemaVersion: MEMEX_DISCOVERY_SCHEMA_VERSION,
        instanceId: HOSTED_INSTANCE_ID,
        displayName: 'Memex Cloud',
        serverVersion: manifestVersion,
        protocolVersion: MEMEX_PROTOCOL_VERSION,
        minExtensionVersion: '0.0.0',
        maxExtensionVersion: null,
        recommendedExtensionVersion: manifestVersion,
        compatibilityUrl: resolveMemexApiUrl(
            endpoints.publicOrigin,
            'compatibility',
        ),
        publicOrigin: endpoints.publicOrigin,
        appUrl: webAppEndpoints.dashboardUrl,
        apiUrl: endpoints.apiUrl,
        functionsUrl: endpoints.functionsUrl,
        providerRuntimeUrl: endpoints.providerRuntimeUrl,
        transcriptionUrl: endpoints.transcriptionUrl,
        publishableKey: getPublishableKey(),
        authUrl: endpoints.authUrl,
        extensionPairingUrl: appendMemexEndpointPath(
            endpoints.authUrl,
            'extension-pairing',
        ),
        adminUrl: `${endpoints.publicOrigin}/settings`,
        serverUpdateUrl: `${endpoints.publicOrigin}/settings`,
        authApiUrl: endpoints.authApiUrl,
        storageUrl: endpoints.storageUrl,
        realtimeUrl: realtimeUrl.toString().replace(/\/$/, ''),
        imagesUrl: endpoints.mediaUrl,
        mediaUrl: endpoints.mediaUrl,
        extensionIds: [OFFICIAL_EXTENSION_ID],
        capabilities: {
            emailAuth: true,
            crossInstanceCollaboration: false,
        },
    }
    return memexInstanceDiscoverySchema.parse({
        ...draft,
        permissionOrigins: originsFromDiscovery(
            draft as MemexInstanceDiscovery,
        ),
    })
}

function withBackendProfileStoreLock<T>(work: () => Promise<T>): Promise<T> {
    return navigator.locks.request(MEMEX_BACKEND_PROFILE_STORAGE_KEY, work)
}

export function loadBackendProfileStore(): Promise<MemexBackendProfileStore> {
    return readBackendProfileStore(false)
}

async function readBackendProfileStore(
    persistDefault: boolean,
): Promise<MemexBackendProfileStore> {
    const stored = await chromeStorageGet<unknown>(
        MEMEX_BACKEND_PROFILE_STORAGE_KEY,
    )
    const parsed = memexBackendProfileStoreSchema.safeParse(stored)
    const store = parsed.success ? parsed.data : undefined
    const defaultOrigin = resolveMemexPublicEndpoints(
        config.hostedAppOrigin,
    ).publicOrigin
    const previousDefault =
        store?.defaultPublicOrigin ?? HOSTED_MEMEX_PUBLIC_ORIGIN
    if (store && previousDefault === defaultOrigin) {
        cacheConfiguredOrigins(store, config.bundledWebAppOrigin)
        return store
    }

    const profiles = store?.profiles ?? []
    const custom =
        defaultOrigin !== HOSTED_MEMEX_PUBLIC_ORIGIN &&
        !config.isLocalWebRuntime
    const profile =
        profiles.find(
            (entry) => entry.discovery.publicOrigin === defaultOrigin,
        ) ??
        createMemexBackendProfile({
            discovery: custom
                ? await discoverMemexInstance(defaultOrigin)
                : createHostedDiscovery(),
            kind: custom ? 'self-hosted' : 'hosted',
        })
    const active = profiles.find((entry) => entry.id === store?.activeProfileId)
    const next: MemexBackendProfileStore = {
        schemaVersion: 1,
        defaultPublicOrigin: defaultOrigin,
        profiles: [
            ...profiles.filter((entry) => entry.id !== profile.id),
            profile,
        ],
        activeProfileId:
            active && active.discovery.publicOrigin !== previousDefault
                ? active.id
                : profile.id,
    }
    if (persistDefault) await saveBackendProfileStore(next)
    cacheConfiguredOrigins(next, config.bundledWebAppOrigin)
    return next
}

async function saveBackendProfileStore(
    store: MemexBackendProfileStore,
): Promise<void> {
    await chromeStorageSet(
        MEMEX_BACKEND_PROFILE_STORAGE_KEY,
        memexBackendProfileStoreSchema.parse(store),
    )
}

function applyProfileRuntime(profile: MemexBackendProfile): void {
    ;(globalThis as GlobalWithMemexWebRuntimeConfig)[
        MEMEX_RUNTIME_CONFIG_GLOBAL
    ] = createMemexWebRuntimeConfig(profile.discovery, profile.authStorageKey)
}

export async function initializeExtensionBackendProfile(
    options: { persistDefault?: boolean } = {},
): Promise<MemexBackendProfile> {
    // Content scripts share the store with the worker but run on page origins.
    const store = options.persistDefault
        ? await withBackendProfileStoreLock(() => readBackendProfileStore(true))
        : await loadBackendProfileStore()
    const active =
        store.profiles.find(
            (profile) => profile.id === store.activeProfileId,
        ) ?? store.profiles[0]
    if (!active) throw new Error('No Memex backend profile is configured')
    applyProfileRuntime(active)
    return active
}

export async function getActiveBackendProfile(): Promise<MemexBackendProfile> {
    const store = await loadBackendProfileStore()
    const profile = store.profiles.find(
        (candidate) => candidate.id === store.activeProfileId,
    )
    if (!profile) throw new Error('Active Memex backend profile is missing')
    return profile
}

async function assertPermissions(discovery: MemexInstanceDiscovery) {
    const contains = await chrome.permissions.contains({
        origins: discovery.permissionOrigins,
    })
    if (!contains) {
        throw new Error(
            'Grant access to the instance origin before adding this server.',
        )
    }
}

export async function addBackendProfile(
    originInput: string,
): Promise<MemexBackendProfile> {
    const origin = normalizeMemexInstanceOriginInput(originInput)
    const discovery = await discoverMemexInstance(origin)
    return withBackendProfileStoreLock(async () => {
        // The instance ID selects the stored profile, so a server must not be
        // able to claim one that belongs to another backend.
        const store = await loadBackendProfileStore()
        const existing = store.profiles.find(
            (entry) => entry.id === discovery.instanceId,
        )
        if (
            discovery.instanceId === HOSTED_INSTANCE_ID ||
            (existing &&
                (existing.kind !== 'self-hosted' ||
                    existing.discovery.publicOrigin !== discovery.publicOrigin))
        ) {
            throw new Error(
                `Instance ${discovery.publicOrigin} claims an instance ID that belongs to another server`,
            )
        }
        await assertPermissions(discovery)

        const profile = createMemexBackendProfile({
            discovery,
            kind: 'self-hosted',
        })
        if (existing) {
            profile.createdAt = existing.createdAt
            if (existing.discovery.publicOrigin === origin) {
                profile.authStorageKey = existing.authStorageKey
            }
        }
        const profiles = existing
            ? store.profiles.map((entry) =>
                  entry.id === profile.id ? profile : entry,
              )
            : [...store.profiles, profile]
        await saveBackendProfileStore({
            ...store,
            profiles,
            activeProfileId: profile.id,
        })
        return profile
    })
}

export async function switchBackendProfile(profileId: string): Promise<void> {
    return withBackendProfileStoreLock(async () => {
        const store = await loadBackendProfileStore()
        const now = Date.now()
        if (!store.profiles.some((profile) => profile.id === profileId)) {
            throw new Error('Backend profile does not exist')
        }
        await saveBackendProfileStore({
            ...store,
            activeProfileId: profileId,
            profiles: store.profiles.map((profile) =>
                profile.id === profileId
                    ? { ...profile, lastUsedAt: now }
                    : profile,
            ),
        })
    })
}

export async function removeBackendProfile(profileId: string): Promise<void> {
    return withBackendProfileStoreLock(async () => {
        const store = await loadBackendProfileStore()
        const target = store.profiles.find(
            (profile) => profile.id === profileId,
        )
        const defaultOrigin =
            store.defaultPublicOrigin || HOSTED_MEMEX_PUBLIC_ORIGIN
        if (
            !target ||
            target.kind === 'hosted' ||
            target.discovery.publicOrigin === defaultOrigin
        ) {
            throw new Error('The default Memex server cannot be removed')
        }
        const profiles = store.profiles.filter(
            (profile) => profile.id !== profileId,
        )
        const activeProfileId =
            store.activeProfileId === profileId
                ? profiles.find(
                      (profile) =>
                          profile.discovery.publicOrigin === defaultOrigin,
                  )?.id
                : store.activeProfileId
        if (!activeProfileId)
            throw new Error('No fallback backend profile exists')
        await chrome.storage.local.remove(target.authStorageKey)
        const retainedPermissionOrigins = new Set(
            profiles.flatMap((profile) => profile.discovery.permissionOrigins),
        )
        const unusedPermissionOrigins =
            target.discovery.permissionOrigins.filter(
                (origin) => !retainedPermissionOrigins.has(origin),
            )
        if (unusedPermissionOrigins.length > 0) {
            await chrome.permissions.remove({
                origins: unusedPermissionOrigins,
            })
        }
        await saveBackendProfileStore({
            ...store,
            profiles,
            activeProfileId,
        })
    })
}

export async function beginExtensionPairing(
    profileId: string,
): Promise<string> {
    const store = await loadBackendProfileStore()
    const profile = store.profiles.find((entry) => entry.id === profileId)
    if (!profile || profile.kind !== 'self-hosted') {
        throw new Error('Select a self-hosted profile before pairing')
    }
    const nonce = `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll(
        '-',
        '',
    )
    const now = Date.now()
    await chromeStorageSet(
        MEMEX_PENDING_PAIRING_STORAGE_KEY,
        memexPendingPairingSchema.parse({
            profileId: profile.id,
            instanceId: profile.discovery.instanceId,
            origin: profile.discovery.publicOrigin,
            nonce,
            createdAt: now,
            expiresAt: now + PAIRING_TTL_MS,
        }),
    )
    const url = new URL(profile.discovery.extensionPairingUrl)
    url.searchParams.set('nonce', nonce)
    url.searchParams.set('instance', profile.discovery.instanceId)
    return url.toString()
}

async function refreshBackendProfileDiscovery(
    profileId: string,
): Promise<void> {
    return withBackendProfileStoreLock(async () => {
        const store = await loadBackendProfileStore()
        const profile = store.profiles.find((entry) => entry.id === profileId)
        if (!profile) throw new Error('Backend profile does not exist')
        const discovery = await discoverMemexInstance(
            profile.discovery.publicOrigin,
        )
        if (discovery.instanceId !== profile.discovery.instanceId) {
            throw new Error('The server reports a different instance')
        }
        await saveBackendProfileStore({
            ...store,
            profiles: store.profiles.map((entry) =>
                entry.id === profileId ? { ...entry, discovery } : entry,
            ),
        })
    })
}

export async function isConfiguredExternalOrigin(
    senderUrl: string | undefined,
): Promise<boolean> {
    if (!senderUrl) return false
    let origin: string
    try {
        origin = new URL(senderUrl).origin
    } catch {
        return false
    }
    await loadBackendProfileStore()
    return hasConfiguredExternalOrigin(origin)
}

async function checkProfileCompatibility({
    backendProfileHttp,
    profileId,
}: {
    backendProfileHttp: BackendProfileHttpServiceInterface
    profileId?: string
}): Promise<MemexStoredCompatibility> {
    const store = await loadBackendProfileStore()
    const profile = profileId
        ? store.profiles.find((entry) => entry.id === profileId)
        : store.profiles.find((entry) => entry.id === store.activeProfileId)
    if (!profile) throw new Error('Backend profile does not exist')
    const extensionVersion = chrome.runtime.getManifest().version
    if (profile.kind === 'hosted') {
        return {
            profileId: profile.id,
            status: 'compatible',
            blocked: false,
            componentToUpdate: null,
            message: 'The extension is connected to Memex Cloud.',
            serverVersion: profile.discovery.serverVersion,
            extensionVersion,
            checkedAt: Date.now(),
        }
    }

    const parsed = await backendProfileHttp.getCompatibility({
        publicOrigin: profile.discovery.publicOrigin,
        extensionVersion,
        instanceId: profile.discovery.instanceId,
    })
    // An older server cannot know that this extension needs a newer one.
    const serverTooOld =
        !parsed.blocked &&
        compareMemexVersions(parsed.serverVersion, MEMEX_MIN_SERVER_VERSION) < 0
    const compatibility = memexStoredCompatibilitySchema.parse({
        profileId: profile.id,
        status: serverTooOld
            ? 'server_update_required'
            : 'errorCode' in parsed
              ? parsed.errorCode
              : parsed.status,
        blocked: serverTooOld || parsed.blocked,
        componentToUpdate: serverTooOld ? 'server' : parsed.componentToUpdate,
        message: serverTooOld
            ? `This extension needs Memex server ${MEMEX_MIN_SERVER_VERSION} or newer. The server runs ${parsed.serverVersion}.`
            : parsed.message,
        serverVersion: parsed.serverVersion,
        extensionVersion,
        checkedAt: Date.now(),
        ...('helpUrl' in parsed && parsed.helpUrl
            ? { helpUrl: parsed.helpUrl }
            : {}),
    })
    const existing =
        (await chromeStorageGet<CompatibilityStore>(
            MEMEX_COMPATIBILITY_STORAGE_KEY,
        )) ?? {}
    await chromeStorageSet(MEMEX_COMPATIBILITY_STORAGE_KEY, {
        ...existing,
        [profile.id]: compatibility,
    })
    return compatibility
}

export async function applyActiveProfileCompatibility({
    compatibility,
    extensionUpdate,
}: {
    compatibility: MemexStoredCompatibility
    extensionUpdate: ExtensionUpdateServiceInterface
}): Promise<void> {
    await withBackendProfileStoreLock(async () => {
        const store = await loadBackendProfileStore()
        if (compatibility.profileId === store.activeProfileId) {
            await applyCompatibilitySignal({ compatibility, extensionUpdate })
        }
    })
}

export function setupBackendProfileRuntime(params: {
    logger: LoggerServiceInterface
    auth: MemexAuthClient
    getPairingAuth: (profile: MemexBackendProfile) => MemexAuthClient
    adminUpdate: AdminUpdateServiceInterface
    backendProfileHttp: BackendProfileHttpServiceInterface
    extensionUpdate: ExtensionUpdateServiceInterface
}) {
    const { auth, adminUpdate, backendProfileHttp, extensionUpdate } = params
    const checkCompatibility = (profileId?: string) =>
        checkProfileCompatibility({ backendProfileHttp, profileId })
    const contextMenuId = 'memex-backend-profile-settings'
    const ensureContextMenu = () => {
        chrome.contextMenus.remove(contextMenuId, () => {
            void chrome.runtime.lastError
            chrome.contextMenus.create({
                id: contextMenuId,
                title: 'Memex server settings',
                contexts: ['action'],
            })
        })
    }
    ensureContextMenu()
    chrome.contextMenus.onClicked.addListener((info) => {
        if (info.menuItemId !== contextMenuId) return
        void chrome.tabs.create({
            url: chrome.runtime.getURL('options.html#instances'),
        })
    })

    const serverUpdate = createServerUpdateRuntime({
        logger: params.logger,
        auth,
        adminUpdate,
        extensionUpdate,
        getActiveProfile: getActiveBackendProfile,
        checkCompatibility,
        applyCompatibility: (compatibility) =>
            applyActiveProfileCompatibility({ compatibility, extensionUpdate }),
        refreshProfileDiscovery: refreshBackendProfileDiscovery,
    })

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message?.type !== MEMEX_SERVER_UPDATE_NOTICE_MESSAGE) return false
        const notice = message as MemexServerUpdateNoticeMessage
        void (async (): Promise<MemexServerUpdateNoticeResponse> => {
            if (sender.id !== chrome.runtime.id) {
                throw new Error('Server update notices come from Memex only')
            }
            if (notice.action === 'open-settings') {
                await serverUpdate.openSettingsPage()
                return { ok: true }
            }
            const status = await serverUpdate.status()
            return {
                ok: true,
                required: status.required,
                isAdmin: status.isAdmin,
                signedIn: status.signedIn,
            }
        })()
            .then((result) => sendResponse(result))
            .catch((error: unknown) =>
                sendResponse({
                    ok: false,
                    error:
                        error instanceof Error ? error.message : String(error),
                } satisfies MemexServerUpdateNoticeResponse),
            )
        return true
    })

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message?.type !== MEMEX_BACKEND_PROFILE_COMMAND) return false
        const command = message as MemexBackendProfileCommand
        void (async () => {
            if (!isExtensionPageSender(sender)) {
                throw new Error(
                    'Only pages from this extension can change server settings',
                )
            }
            if (command.action === 'server-update-status') {
                return { serverUpdate: await serverUpdate.pageStatus() }
            }
            if (command.action === 'request-server-update') {
                return { update: await serverUpdate.request() }
            }
            if (command.action === 'list') {
                return {
                    store: await loadBackendProfileStore(),
                    compatibility:
                        (await chromeStorageGet<CompatibilityStore>(
                            MEMEX_COMPATIBILITY_STORAGE_KEY,
                        )) ?? {},
                }
            }
            if (command.action === 'add') {
                const profile = await addBackendProfile(command.origin)
                setTimeout(() => chrome.runtime.reload(), 250)
                return { profile, reloadRequired: true }
            }
            if (command.action === 'switch') {
                await switchBackendProfile(command.profileId)
                setTimeout(() => chrome.runtime.reload(), 250)
                return { reloadRequired: true }
            }
            if (command.action === 'remove') {
                await removeBackendProfile(command.profileId)
                setTimeout(() => chrome.runtime.reload(), 250)
                return { reloadRequired: true }
            }
            if (command.action === 'begin-pairing') {
                const url = await beginExtensionPairing(command.profileId)
                await chrome.tabs.create({ url })
                return { opened: true }
            }
            const compatibility = await checkCompatibility(command.profileId)
            await applyActiveProfileCompatibility({
                compatibility,
                extensionUpdate,
            })
            return { compatibility }
        })()
            .then((result) => sendResponse({ ok: true, ...result }))
            .catch((error: unknown) =>
                sendResponse({
                    ok: false,
                    error:
                        error instanceof Error ? error.message : String(error),
                }),
            )
        return true
    })

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message?.type !== MEMEX_EXTENSION_PAIRING_MESSAGE) return false
        void (async () => {
            if (
                sender.id !== chrome.runtime.id ||
                sender.frameId !== 0 ||
                sender.tab?.id == null
            ) {
                throw new Error(
                    'Pairing must come from the Memex content bridge',
                )
            }
            const payload = memexExtensionPairingMessageSchema.parse(message)
            const pending = memexPendingPairingSchema.parse(
                await chromeStorageGet<unknown>(
                    MEMEX_PENDING_PAIRING_STORAGE_KEY,
                ),
            )
            const senderUrl = sender.url
                ? new URL(sender.url)
                : sender.tab.url
                  ? new URL(sender.tab.url)
                  : null
            if (
                pending.expiresAt <= Date.now() ||
                senderUrl?.origin !== pending.origin ||
                payload.instanceId !== pending.instanceId ||
                payload.nonce !== pending.nonce
            ) {
                throw new Error(
                    'Pairing message does not match a pending request',
                )
            }
            const hasPermission = await chrome.permissions.contains({
                origins: [permissionPatternForOrigin(pending.origin)],
            })
            if (!hasPermission) {
                throw new Error('Instance origin permission was revoked')
            }
            const store = await loadBackendProfileStore()
            const profile = store.profiles.find(
                (entry) => entry.id === pending.profileId,
            )
            if (!profile) throw new Error('Pairing profile no longer exists')
            const expectedPairingUrl = new URL(
                profile.discovery.extensionPairingUrl,
            )
            if (
                senderUrl?.origin !== expectedPairingUrl.origin ||
                senderUrl.pathname.replace(/\/+$/, '') !==
                    expectedPairingUrl.pathname.replace(/\/+$/, '')
            ) {
                throw new Error('Pairing page is not authorized')
            }
            const session = await backendProfileHttp.exchangePairingCode({
                publicOrigin: profile.discovery.publicOrigin,
                instanceId: payload.instanceId,
                nonce: payload.nonce,
                code: payload.code,
            })
            await withBackendProfileStoreLock(async () => {
                const current = await loadBackendProfileStore()
                if (
                    !current.profiles.some(
                        (entry) =>
                            entry.id === profile.id &&
                            entry.authStorageKey === profile.authStorageKey &&
                            entry.discovery.publicOrigin ===
                                profile.discovery.publicOrigin,
                    )
                ) {
                    throw new Error('Pairing profile changed during sign-in')
                }
                await params.getPairingAuth(profile).restoreSession({
                    access_token: session.accessToken,
                    refresh_token: session.refreshToken,
                })
            })
            await chrome.storage.local.remove(MEMEX_PENDING_PAIRING_STORAGE_KEY)
            return { status: 'success' }
        })()
            .then((result) => sendResponse(result))
            .catch((error: unknown) =>
                sendResponse({
                    status: 'error',
                    message:
                        error instanceof Error ? error.message : String(error),
                }),
            )
        return true
    })
    return { checkCompatibility }
}

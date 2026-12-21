import { Effect } from 'effect'
import type { LogicPluginFactories } from '@app/common/features/core/logic/logic'
import type {
    ManageXSyncInput,
    XSyncImportFeed,
} from '@app/common/features/x-sync/types'
import type { ShortcutActionId } from '@app/common/features/users/types'
import {
    type InstagramSaveType,
    type TikTokSaveType,
    type FacebookReelSaveType,
    type TwitterSaveType,
    type YoutubeShortsSaveType,
} from '@app/common/features/page-interactions/constants'
import type { ExtUIEvent } from '@/ui-scripts/types'
import type { XDeveloperCredentialInput } from '@app/common/features/twitter/x-developer-credentials'
import type { FeatureFlagId } from '@app/common/features/feature-flags'
import type {
    UserProfileSocialLinks,
    UserSettings,
} from '@app/common/features/users/types'
import type {
    AiRuntimeConnection,
    AiRuntimeModel,
    AiRuntimeProvider,
    AiRuntimeTaskKind,
} from '@app/common/features/ai-runtime'
import type { PublicUserProfile } from '@app/common/features/users/cloud-functions/types'
import type { ProcessedUserAvatarImage } from '@/features/user-profile/types'
import { type MemexHandleValidationResult } from '@/utils/memex-handle-profile-edit'
import type {
    LogicPluginLifecycle,
    TaskName,
} from '@app/common/features/core/logic/logic'
import { Logic } from '@app/common/features/core/logic/logic'
import { getXSyncOAuthScopes } from '@/features/auth/services/oauth-scopes'
import { parseProviderRuntimeModelSelectionValue } from '@app/common/features/ai-runtime/model-selection'
import {
    DEFAULT_USER_PROFILE_SOCIAL_LINKS,
    SETTINGS_CONFIG,
} from '@app/common/features/users/types'
import {
    hydrateUserSettingsFromStorage,
    serializeUserSettingsForStorage,
} from '@app/common/features/users/settings-storage'
import {
    buildNextFacebookReelsIntegrationSaveTypes,
    buildNextInstagramIntegrationSaveTypes,
    buildNextTikTokIntegrationSaveTypes,
    buildNextXIntegrationSaveTypes,
    buildNextYoutubeShortsIntegrationSaveTypes,
} from './social-integration-helpers'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { isLifetimeBillingPlan } from '@app/common/features/entitlements/plan-catalog'
import { requestRestorePurchaseFlow } from '@/features/entitlements/ui/restore-purchase-flow'
import {
    getMemexUserAvatarUrl,
    getMemexUserBannerUrl,
} from '@/utils/user-avatar-url'
import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import { generateUUID } from '@app/common/utils/generate-uuid'
import {
    buildXLinkAuthRelayUrl,
    X_LINK_START_QUERY_PARAM,
} from '@/features/auth/ui/hosted-oauth-popup'
import { getMemexUrl } from '@/utils/memex-url-utils'
import { consumeOAuthRelayProviderTokenFromWindow } from '@/features/auth/utils/oauth-relay-provider-token'
import {
    forceKindleImportSync,
    startKindleImportLoginFlow,
} from '@/features/kindle-import/ui/start-login-flow'
import { getMemexHandleProfileEditIssue } from '@/utils/memex-handle-profile-edit'
import type { SettingsLogicState } from './logic-state'
import { mapUserDocToPublicProfile } from './public-profile'
import { LatestRequest } from '@/features/cancellation/latest-request'
import { AdminUpdateService } from '@/features/self-hosting/services/admin-update-service'
import {
    RESTORE_PURCHASE_SOURCE,
    USER_AVATAR_FALLBACK_MAX_BYTES,
    USER_AVATAR_MAX_DIMENSION,
    USER_BANNER_FALLBACK_MAX_BYTES,
    USER_BANNER_MAX_DIMENSION,
    USER_PROFILE_WEBP_MIME_TYPE,
    type SettingsLogicDependencies,
    type SettingsLogicDeps,
    type SettingsLogicProps,
} from './logic-types'
export type {
    SettingsLogicDependencies,
    SettingsLogicDeps,
    SettingsLogicProps,
} from './logic-types'
export {
    getMemexHandleProfileEditError,
    getMemexHandleProfileEditIssue,
    type MemexHandleProfileEditIssue,
} from '@/utils/memex-handle-profile-edit'
const HOSTED_X_LINK_POPUP_POLL_INTERVAL_MS = 250
const MANUAL_LINKING_DISABLED_MESSAGE =
    'X account linking is disabled on this Memex server. Enable manual account linking on the active server, then try again.'
const SOCIAL_LINK_KEYS = [
    'website',
    'facebook',
    'reddit',
    'tiktok',
    'instagram',
    'substack',
    'youtube',
] as const
type EditableSocialLinkKey = (typeof SOCIAL_LINK_KEYS)[number]
type SearchableText = string | null | undefined | SearchableText[]
export type ProfileEditSnapshot = {
    displayName: string
    bio: string
    memexHandle: string
    twitterHandle: string
    socialLinks: UserProfileSocialLinks
    savedOtherSocialLinkCount: number
}
type ProfileEditSource = {
    id?: string | null
    name?: string | null
    bio?: string | null
    memexHandle?: string | null
    twitterHandle?: string | null
    socialLinks?: UserProfileSocialLinks
}
function flattenSearchableText(text: SearchableText): string[] {
    if (Array.isArray(text)) {
        return text.flatMap(flattenSearchableText)
    }
    return text ? [text] : []
}
export function getSettingsSearchTerms(query?: string): string[] {
    return (query ?? '')
        .toLowerCase()
        .trim()
        .split(/\s+/)
        .filter((term) => term.length > 0)
}
export function getSettingsSearchMatchScore(
    text: SearchableText,
    query?: string,
): number {
    const terms = getSettingsSearchTerms(query)
    if (terms.length === 0) {
        return 0
    }
    const lowerTexts = flattenSearchableText(text).map((value) =>
        value.toLowerCase(),
    )
    return terms.filter((term) =>
        lowerTexts.some((lowerText) => lowerText.includes(term)),
    ).length
}
export function matchesSettingsSearch(
    text: SearchableText,
    query?: string,
): boolean {
    const terms = getSettingsSearchTerms(query)
    if (terms.length === 0) {
        return true
    }
    return getSettingsSearchMatchScore(text, query) > 0
}
function getProfileFromXErrorMessage(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error)
    if (message.toLowerCase().includes('manual linking is disabled')) {
        return MANUAL_LINKING_DISABLED_MESSAGE
    }
    return error instanceof Error
        ? error.message
        : 'Failed to fetch profile from X'
}
function isMissingLinkedXProfileMetadataError(error: unknown): boolean {
    return (
        error instanceof Error &&
        error.message
            .toLowerCase()
            .includes('missing linked x profile metadata')
    )
}
export class SettingsLogic<
    Props extends SettingsLogicProps = SettingsLogicProps,
    Plugins extends Record<string, LogicPluginLifecycle> = Record<
        string,
        never
    >,
    Deps extends SettingsLogicDeps = SettingsLogicDeps,
> extends Logic<
    Deps & { initialInputs: Props },
    SettingsLogicState,
    never,
    Plugins
> {
    private savedMessageTimeout: ReturnType<typeof setTimeout> | null = null
    private profileEditLoadRequestId = 0
    private stopUIEventListener: (() => void) | undefined
    private readonly pendingSettingsTasks = new Map<
        TaskName<SettingsLogicState>,
        Promise<void>
    >()
    protected runSettingsTask<Result>(
        name: TaskName<SettingsLogicState>,
        task: () => Promise<Result>,
    ): Promise<Result> {
        const run = async (): Promise<Result> => {
            if (this.signal.aborted) return task()
            let result!: Result
            let failure:
                | {
                      error: unknown
                  }
                | undefined
            await this.executeTask(name, async () => {
                try {
                    result = await task()
                } catch (error) {
                    failure = {
                        error,
                    }
                    throw error
                }
            })
            if (failure) throw failure.error
            return result
        }
        const previous = this.pendingSettingsTasks.get(name)
        const current = previous ? previous.then(run) : run()
        const settled = current.then(
            () => undefined,
            () => undefined,
        )
        this.pendingSettingsTasks.set(name, settled)
        void settled.then(() => {
            if (this.pendingSettingsTasks.get(name) === settled) {
                this.pendingSettingsTasks.delete(name)
            }
        })
        return current
    }
    private readonly instanceAdminAccessRequest = new LatestRequest(this.signal)

    checkInstanceAdminAccess = async (): Promise<void> => {
        const signal = this.instanceAdminAccessRequest.start()
        const context = this.currentInputs.instanceAdminContext
        this.setState({
            instanceAdminAccess: context ? null : false,
            instanceAdminAccessError: false,
        })
        if (!context) return
        try {
            const session = await this.deps.bgModules.auth.refreshIdToken()
            if (signal.aborted) return
            const status = await new AdminUpdateService().status({
                publicOrigin: context.publicOrigin,
                accessToken: session.accessToken,
                signal,
            })
            if (signal.aborted) return
            this.setState({ instanceAdminAccess: status != null })
        } catch (error) {
            if (signal.aborted) return
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'settings-instance-admin-access',
                    errorClass: 'yellow',
                },
            })
            this.setState({
                instanceAdminAccess: false,
                instanceAdminAccessError: true,
            })
        }
    }

    protected async onInitialize(): Promise<void> {
        void this.deps.globalLogic.plugins.settings.refreshDeferredSettings()
        this.stopUIEventListener = this.listen(
            this.currentInputs.events,
            this.handleUIEvent,
        )
        await Promise.all([
            this.checkInstanceAdminAccess(),
            this.loadSettingsForSettingsRoute().catch((error) => {
                this.deps.services.logger.error(
                    'Failed to load full settings for settings route',
                    { error },
                )
            }),
            this.loadSensitiveSettingHints().catch((error) => {
                this.deps.services.logger.error(
                    'Failed to load stored secret hints',
                    { error },
                )
            }),
            this.refreshEntitlements().catch((error) => {
                this.deps.services.logger.error(
                    'Failed to refresh entitlements for settings',
                    { error },
                )
            }),
            this.refreshAiRuntimeSettings()
                .then(() =>
                    this.refreshAiRuntimeModels({
                        onlyMissing: true,
                    }),
                )
                .catch(() => undefined),
            this.refreshXDeveloperCredentialStatus().catch(() => undefined),
            this.refreshXSync().catch(() => undefined),
        ])
    }
    protected onInputsChange(previous: Readonly<Props>): void {
        if (
            previous.instanceAdminContext?.userId !==
                this.currentInputs.instanceAdminContext?.userId ||
            previous.instanceAdminContext?.publicOrigin !==
                this.currentInputs.instanceAdminContext?.publicOrigin
        ) {
            void this.checkInstanceAdminAccess()
        }
        if (
            this.stopUIEventListener &&
            previous.events !== this.currentInputs.events
        ) {
            this.stopUIEventListener()
            this.stopUIEventListener = this.listen(
                this.currentInputs.events,
                this.handleUIEvent,
            )
        }
    }
    protected async onCleanup(): Promise<void> {
        if (this.savedMessageTimeout != null) {
            clearTimeout(this.savedMessageTimeout)
            this.savedMessageTimeout = null
        }
    }
    private async runAtomicSettingsMutation(
        mutation: () => Promise<void>,
    ): Promise<void> {
        await this.runSettingsTask('settingsMutation', async () => {
            await mutation()
            if (!this.signal.aborted) this.showSavedMessage()
        })
    }
    private getCurrentRouteSettings(): UserSettings {
        return (
            this.state.settingsForSettingsRoute ??
            this.deps.globalLogic.plugins.settings.state.settings ??
            SETTINGS_CONFIG
        )
    }
    private async loadSettingsForSettingsRoute(): Promise<void> {
        return this.runSettingsTask('loadSettings', async () => {
            const settingsModule = this.deps.bgModules?.settings
            const getSettingsForSettingsRoute =
                settingsModule?.getSettingsForSettingsRoute
            if (typeof getSettingsForSettingsRoute !== 'function') {
                return
            }
            const settingsBeforeRead = this.state.settingsForSettingsRoute
            const settings =
                await getSettingsForSettingsRoute.call(settingsModule)
            // A change made while the read was in flight is newer than the
            // read; its own save puts the stored settings in place.
            if (this.state.settingsForSettingsRoute !== settingsBeforeRead) {
                return
            }
            const hydratedSettings = settings
                ? hydrateUserSettingsFromStorage(settings)
                : undefined
            this.setState({
                settingsForSettingsRoute: hydratedSettings,
            })
        })
    }
    private async loadSensitiveSettingHints(): Promise<void> {
        const sensitiveSettingHints =
            await this.deps.bgModules.settings.getSensitiveSettingHints()
        this.setState({
            sensitiveSettingHints,
        })
    }
    private async updateSettingsForSettingsRoute(
        settings: UserSettings,
        shouldApplyResult: () => boolean = () => true,
    ): Promise<UserSettings> {
        const persistedSettings =
            typeof this.deps.bgModules.settings
                .updateSettingsForSettingsRoute === 'function'
                ? await this.deps.bgModules.settings.updateSettingsForSettingsRoute(
                      settings,
                  )
                : await this.deps.bgModules.settings.updateSettings(settings)
        const hydratedSettings =
            hydrateUserSettingsFromStorage(persistedSettings)
        if (shouldApplyResult()) {
            this.setState({
                settingsForSettingsRoute: hydratedSettings,
            })
        }
        return hydratedSettings
    }
    private mergeSettingConfig(
        settingId: string,
        config: Partial<Record<string, unknown>>,
    ): UserSettings {
        const storedConfigs = serializeUserSettingsForStorage(
            this.getCurrentRouteSettings(),
        )
        storedConfigs[settingId] = {
            ...storedConfigs[settingId],
            ...config,
        }
        return hydrateUserSettingsFromStorage(storedConfigs)
    }
    private async updateSettingConfig(
        settingId: string,
        config: Partial<Record<string, unknown>>,
        shouldApplyResult?: () => boolean,
    ): Promise<UserSettings> {
        return this.updateSettingsForSettingsRoute(
            this.mergeSettingConfig(settingId, config),
            shouldApplyResult,
        )
    }
    private pendingSettingConfigMutations: {
        settingId: string
        config: Partial<Record<string, unknown>>
        previousValues: Record<string, unknown>
    }[] = []
    /**
     * Shows the new value at once, then saves it. A failure restores only the
     * fields this change set, and only while they still hold its value. The
     * saved settings replace the state once the last pending change returns.
     */
    private async mutateSettingConfig(
        settingId: string,
        config: Partial<Record<string, unknown>>,
    ): Promise<boolean> {
        const storedBefore = serializeUserSettingsForStorage(
            this.getCurrentRouteSettings(),
        )[settingId] as Record<string, unknown> | undefined
        const previousValues: Record<string, unknown> = {}
        for (const key of Object.keys(config)) {
            previousValues[key] = storedBefore?.[key]
        }
        this.setState({
            settingsForSettingsRoute: this.mergeSettingConfig(
                settingId,
                config,
            ),
        })
        const pending = { settingId, config, previousValues }
        this.pendingSettingConfigMutations.push(pending)
        try {
            await this.runAtomicSettingsMutation(async () => {
                try {
                    const stored = serializeUserSettingsForStorage(
                        this.getCurrentRouteSettings(),
                    )
                    // Each save includes only its own edit. Later edits are still
                    // visible in the UI and each gets its own write.
                    for (const later of this.pendingSettingConfigMutations
                        .slice(1)
                        .toReversed()) {
                        const current = { ...stored[later.settingId] }
                        for (const key of Object.keys(later.config)) {
                            if (
                                JSON.stringify(current[key]) ===
                                JSON.stringify(later.config[key])
                            ) {
                                if (later.previousValues[key] === undefined) {
                                    delete current[key]
                                } else {
                                    current[key] = later.previousValues[key]
                                }
                            }
                        }
                        stored[later.settingId] = current
                    }
                    stored[settingId] = { ...stored[settingId], ...config }
                    await this.updateSettingsForSettingsRoute(
                        hydrateUserSettingsFromStorage(stored),
                        () => this.pendingSettingConfigMutations.length === 1,
                    )
                } catch (error) {
                    if (!this.signal.aborted) {
                        const storedConfigs = serializeUserSettingsForStorage(
                            this.getCurrentRouteSettings(),
                        )
                        const restored: Record<string, unknown> = {
                            ...storedConfigs[settingId],
                        }
                        for (const key of Object.keys(config)) {
                            const later = this.pendingSettingConfigMutations
                                .slice(1)
                                .find(
                                    (entry) =>
                                        entry.settingId === settingId &&
                                        Object.hasOwn(entry.config, key),
                                )
                            if (later) {
                                later.previousValues[key] = previousValues[key]
                                continue
                            }
                            if (
                                JSON.stringify(restored[key]) ===
                                JSON.stringify(config[key])
                            ) {
                                if (previousValues[key] === undefined) {
                                    delete restored[key]
                                } else {
                                    restored[key] = previousValues[key]
                                }
                            }
                        }
                        storedConfigs[settingId] = restored
                        this.setState({
                            settingsForSettingsRoute:
                                hydrateUserSettingsFromStorage(storedConfigs),
                        })
                    }
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context: 'settings-update-failed',
                            errorClass: 'yellow',
                        },
                    })
                    throw error
                } finally {
                    this.pendingSettingConfigMutations.splice(
                        this.pendingSettingConfigMutations.indexOf(pending),
                        1,
                    )
                }
            })
            return true
        } catch {
            // The task records the error after the rollback.
            return false
        }
    }
    private async updateHighlightColorsConfig(config: {
        defaultColor?: number
        colorId?: string
        colorValue?: string
    }): Promise<UserSettings> {
        const storedConfigs = serializeUserSettingsForStorage(
            this.getCurrentRouteSettings(),
        )
        const highlightColorsId = SETTINGS_CONFIG.highlightColors.id
        const currentConfig = storedConfigs[highlightColorsId] as
            | {
                  colors?: Record<
                      number,
                      {
                          id: string
                          label: string
                          value: string
                      }
                  >
              }
            | undefined
        const updatedColors = {
            ...(currentConfig?.colors ?? {}),
        }
        if (config.colorId !== undefined && config.colorValue !== undefined) {
            const numId = Number(config.colorId)
            if (Number.isFinite(numId)) {
                const existingColor = updatedColors[numId]
                updatedColors[numId] = {
                    ...existingColor,
                    id: config.colorId,
                    value: config.colorValue,
                    label: existingColor?.label ?? config.colorId,
                }
            }
        }
        storedConfigs[highlightColorsId] = {
            ...storedConfigs[highlightColorsId],
            colors: updatedColors,
            ...(config.defaultColor !== undefined
                ? {
                      defaultColor: config.defaultColor,
                  }
                : {}),
        }
        return this.updateSettingsForSettingsRoute(
            hydrateUserSettingsFromStorage(storedConfigs),
        )
    }
    constructor(
        deps: Deps & {
            initialInputs: Props
            plugins?: LogicPluginFactories<Deps, Plugins>
        },
    ) {
        super({
            deps,
            plugins: deps.plugins,
            initialState: {
                instanceAdminAccess: null,
                instanceAdminAccessError: false,
                loadSettingsState: 'pristine',
                loadSettingsError: null,
                settingsMutationState: 'pristine',
                settingsMutationError: null,
                billingPortalState: 'pristine',
                billingPortalError: null,
                aiProviderConnectedState: 'pristine',
                aiProviderConnectedError: null,
                removeAiRuntimeConnectionState: 'pristine',
                removeAiRuntimeConnectionError: null,
                updateAiRuntimeTaskPreferenceState: 'pristine',
                updateAiRuntimeTaskPreferenceError: null,
                xDeveloperCredentialStatusState: 'pristine',
                xDeveloperCredentialStatusError: null,
                profileActionState: 'pristine',
                profileActionError: null,
                profileEditLoadState: 'pristine',
                profileEditLoadError: null,
                searchQuery: '',
                searchLinkQuery: null,
                showDeleteAccountConfirmation: false,
                deleteAccountConfirmationText: '',
                deleteAccountState: 'pristine',
                deleteAccountError: null,
                uninstallExtensionState: 'pristine',
                generateMcpApiKeyState: 'pristine',
                generateMcpApiKeyError: null,
                updateOpenRouterKeyState: 'pristine',
                updateOpenRouterKeyError: null,
                updateXDeveloperCredentialsState: 'pristine',
                updateXDeveloperCredentialsError: null,
                updateMasterPromptState: 'pristine',
                updateMasterPromptError: null,
                restorePurchaseState: 'pristine',
                restorePurchaseError: null,
                kindleManualSyncState: 'pristine',
                entitlementsRefreshState: 'pristine',
                entitlementsRefreshError: null,
                updateUserProfileState: 'pristine',
                updateUserProfileError: null,
                uploadUserAvatarState: 'pristine',
                uploadUserAvatarError: null,
                uploadUserBannerState: 'pristine',
                uploadUserBannerError: null,
                fetchXProfileState: 'pristine',
                fetchXProfileError: null,
                unlinkXProfileState: 'pristine',
                unlinkXProfileError: null,
                restorePurchaseResult: null,
                kindleManualSyncError: null,
                openRouterKeyError: null,
                xDeveloperCredentialStatus: null,
                xDeveloperCredentialError: null,
                xSyncState: 'pristine',
                xSyncStatus: null,
                xSyncEstimate: null,
                xSyncError: null,
                editDisplayName: '',
                editBio: '',
                editMemexHandle: '',
                editTwitterHandle: '',
                editSocialLinks: {
                    ...DEFAULT_USER_PROFILE_SOCIAL_LINKS,
                    other: [''],
                },
                savedEditOtherSocialLinkCount: 0,
                memexHandleValidation: {
                    isValid: true,
                    message: null,
                    issueKind: null,
                    availabilityState: 'pristine',
                },
                profileEditSnapshot: null,
                profileEditError: null,
                avatarRefreshKey: 0,
                bannerRefreshKey: 0,
                showSavedMessage: false,
                settingsForSettingsRoute: undefined,
                sensitiveSettingHints: null,
                revealedMcpApiKey: null,
                aiRuntimePreferences: {},
                aiProviderConnectionDialog: null,
                aiRuntimeValidatingConnections: {},
                aiRuntimeState: 'pristine',
                aiRuntimeError: null,
            },
        })
    }
    refreshAiRuntimeSettings = async (): Promise<void> => {
        let taskFailure:
            | {
                  error: unknown
              }
            | undefined
        await this.runSettingsTask('aiRuntime', async () => {
            try {
                this.setState({
                    aiRuntimeError: null,
                })
                try {
                    const taskKinds: AiRuntimeTaskKind[] = [
                        'chat',
                        'auto_tagging',
                        'content_summary',
                    ]
                    const preferences = await Promise.all(
                        taskKinds.map((taskKind) =>
                            this.deps.bgModules.aiExecutions.getTaskPreference(
                                taskKind,
                            ),
                        ),
                    )
                    this.setState({
                        aiRuntimePreferences: Object.fromEntries(
                            taskKinds.map((taskKind, index) => [
                                taskKind,
                                preferences[index] ?? null,
                            ]),
                        ),
                    })
                } catch (error) {
                    this.setState({
                        aiRuntimeError:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    })
                    throw error
                }
            } catch (error) {
                taskFailure = {
                    error,
                }
                throw error
            }
        }).then(() => {
            if (taskFailure) throw taskFailure.error
        })
    }
    refreshAiRuntimeModels = async (
        options: {
            onlyMissing?: boolean
        } = {},
    ): Promise<void> => {
        let taskFailure:
            | {
                  error: unknown
              }
            | undefined
        await this.runSettingsTask('aiRuntime', async () => {
            try {
                this.setState({
                    aiRuntimeError: null,
                })
                try {
                    const connections = (
                        await this.deps.bgModules.aiExecutions.listConnections()
                    ).filter(
                        (connection) =>
                            connection.status === 'connected' &&
                            connection.provider !== 'openrouter',
                    )
                    if (this.signal.aborted) return
                    const currentSettings = this.getCurrentRouteSettings()
                    const cachedConnections =
                        currentSettings.aiChat.config.providerRuntime
                            .connections
                    const connectionsToRefresh = options.onlyMissing
                        ? connections.filter(
                              (connection) =>
                                  (cachedConnections[connection.id]
                                      ?.availableModels.length ?? 0) === 0,
                          )
                        : connections
                    if (connectionsToRefresh.length === 0) return
                    const modelResults = await Promise.allSettled(
                        connectionsToRefresh.map(
                            async (
                                connection,
                            ): Promise<{
                                connection: AiRuntimeConnection
                                models: AiRuntimeModel[]
                            }> => ({
                                connection,
                                // Missing lists load the server's cached list;
                                // the Refresh button rediscovers them.
                                models: (options.onlyMissing
                                    ? await this.deps.bgModules.aiExecutions.listConnectionModels(
                                          connection.id,
                                      )
                                    : await this.deps.bgModules.aiExecutions.refreshConnectionModels(
                                          connection.id,
                                      )
                                ).sort((left, right) =>
                                    left.name.localeCompare(right.name),
                                ),
                            }),
                        ),
                    )
                    if (this.signal.aborted) return
                    const refreshed = modelResults.flatMap((result) =>
                        result.status === 'fulfilled' ? [result.value] : [],
                    )
                    const errors = modelResults.flatMap((result) =>
                        result.status === 'rejected'
                            ? [
                                  result.reason instanceof Error
                                      ? result.reason.message
                                      : String(result.reason),
                              ]
                            : [],
                    )
                    if (refreshed.length > 0) {
                        await this.runSettingsTask(
                            'settingsMutation',
                            async () => {
                                if (this.signal.aborted) return
                                const activeConnections =
                                    await this.deps.bgModules.aiExecutions.listConnections()
                                if (this.signal.aborted) return
                                const providerRuntime =
                                    this.getCurrentRouteSettings().aiChat.config
                                        .providerRuntime
                                const nextConnections = {
                                    ...providerRuntime.connections,
                                }
                                const modelsUpdatedAt = Date.now()
                                let changed = false
                                for (const {
                                    connection,
                                    models,
                                } of refreshed) {
                                    const active = activeConnections.find(
                                        (item) => item.id === connection.id,
                                    )
                                    if (
                                        active?.status !== 'connected' ||
                                        active.provider !==
                                            connection.provider ||
                                        active.authMode !==
                                            connection.authMode ||
                                        active.credential?.id !==
                                            connection.credential?.id
                                    ) {
                                        continue
                                    }
                                    nextConnections[connection.id] = {
                                        provider: connection.provider,
                                        selectedModelId:
                                            nextConnections[connection.id]
                                                ?.selectedModelId ?? null,
                                        availableModels: models,
                                        modelsUpdatedAt,
                                    }
                                    changed = true
                                }
                                if (changed) {
                                    await this.updateSettingConfig(
                                        SETTINGS_CONFIG.aiChat.id,
                                        {
                                            providerRuntime: {
                                                ...providerRuntime,
                                                connections: nextConnections,
                                            },
                                        },
                                    )
                                }
                            },
                        )
                        if (this.signal.aborted) return
                    }
                    if (errors.length > 0) {
                        const error = new Error(errors[0])
                        this.setState({
                            aiRuntimeError: error.message,
                        })
                        if (refreshed.length === 0) throw error
                    }
                } catch (error) {
                    this.setState({
                        aiRuntimeError:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    })
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context:
                                'settings-ai-runtime-models-refresh-failed',
                            errorClass: 'yellow',
                        },
                    })
                    throw error
                }
            } catch (error) {
                taskFailure = {
                    error,
                }
                throw error
            }
        }).then(() => {
            if (taskFailure) throw taskFailure.error
        })
    }
    openAiProviderConnection = (
        defaultProvider?: AiRuntimeProvider,
        mode:
            | 'connection-required'
            | 'connection-failed' = 'connection-required',
    ): void => {
        this.setState({
            aiProviderConnectionDialog: {
                defaultProvider,
                mode,
            },
        })
    }
    closeAiProviderConnection = (): void => {
        this.setState({
            aiProviderConnectionDialog: null,
        })
    }
    onAiProviderConnected = async (): Promise<void> => {
        return this.runSettingsTask('aiProviderConnected', async () => {
            await this.deps.bgModules.settings.refreshSettings({
                afterPending: true,
            })
            await this.loadSettingsForSettingsRoute()
            await this.refreshAiRuntimeSettings()
            await this.refreshAiRuntimeModels({
                onlyMissing: true,
            }).catch(() => undefined)
            this.closeAiProviderConnection()
        })
    }
    openBillingPortal = async (): Promise<void> => {
        return this.runSettingsTask('billingPortal', async () => {
            let portalWindow: Window | null = null
            const closePortalWindow = () => portalWindow?.close()
            this.signal.addEventListener('abort', closePortalWindow, {
                once: true,
            })
            try {
                portalWindow = window.open('about:blank', '_blank')
                if (portalWindow) portalWindow.opener = null
                const { portalUrl } =
                    await this.deps.bgModules.entitlements.createBillingPortal()
                if (this.signal.aborted) {
                    portalWindow?.close()
                    return
                }
                if (portalWindow) {
                    portalWindow.location.replace(portalUrl)
                } else {
                    window.open(portalUrl, '_blank', 'noopener,noreferrer')
                }
            } catch (error) {
                portalWindow?.close()
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'settings-open-billing-portal',
                        errorClass: 'yellow',
                    },
                })
                throw error
            } finally {
                this.signal.removeEventListener('abort', closePortalWindow)
            }
        }).catch(() => {
            // The task reports the failure beside the Manage button.
        })
    }
    removeAiRuntimeConnection = async (connectionId: string): Promise<void> => {
        return this.runSettingsTask('removeAiRuntimeConnection', async () => {
            await this.deps.bgModules.aiExecutions.deleteConnection(
                connectionId,
            )
            await this.refreshAiRuntimeSettings()
        })
    }
    validateAiRuntimeConnection = async (
        connectionId: string,
    ): Promise<void> => {
        if (this.state.aiRuntimeValidatingConnections[connectionId]) return
        const connection =
            this.deps.globalLogic.plugins.settings.state.settings?.aiChat.config.aiProviderConnections.find(
                (entry) => entry.id === connectionId,
            )
        this.setState({
            aiRuntimeError: null,
            aiRuntimeValidatingConnections: {
                ...this.state.aiRuntimeValidatingConnections,
                [connectionId]: true,
            },
        })
        try {
            if (
                connection?.authMode === 'subscription' &&
                connection.status === 'reauthentication_required' &&
                connection.provider !== 'openrouter'
            ) {
                this.openAiProviderConnection(
                    connection.provider,
                    'connection-failed',
                )
                return
            }
            try {
                await this.deps.bgModules.aiExecutions.validateConnection(
                    connectionId,
                )
            } finally {
                await this.refreshAiRuntimeSettings()
            }
            await this.refreshAiRuntimeModels({
                onlyMissing: true,
            }).catch(() => undefined)
        } catch (error) {
            this.setState({
                aiRuntimeError:
                    error instanceof Error ? error.message : String(error),
            })
        } finally {
            this.setState({
                aiRuntimeValidatingConnections: {
                    ...this.state.aiRuntimeValidatingConnections,
                    [connectionId]: false,
                },
            })
        }
    }
    updateAiRuntimeTaskPreference = async (params: {
        taskKind: AiRuntimeTaskKind
        connectionId: string | null
        modelId: string | null
    }): Promise<void> => {
        return this.runSettingsTask(
            'updateAiRuntimeTaskPreference',
            async () => {
                const currentPreference =
                    this.state.aiRuntimePreferences[params.taskKind]
                const preference =
                    await this.deps.bgModules.aiExecutions.updateTaskPreference(
                        params.taskKind,
                        {
                            connectionId: params.connectionId,
                            modelId: params.modelId,
                            betaEnabled: currentPreference?.betaEnabled ?? true,
                        },
                    )
                this.setState({
                    aiRuntimePreferences: {
                        ...this.state.aiRuntimePreferences,
                        [params.taskKind]: preference,
                    },
                })
            },
        )
    }
    /** Selects a model when the value parses as a provider runtime model selection. */
    selectAiRuntimeTaskModel = (
        taskKind: AiRuntimeTaskKind,
        value: string | number | null,
    ): void => {
        if (value === null) {
            return
        }
        if (!parseProviderRuntimeModelSelectionValue(String(value))) {
            return
        }
        void this.updateAiRuntimeTaskPreference({
            taskKind,
            connectionId: null,
            modelId: String(value),
        })
    }
    selectAskButtonProvider = (value: string | number | null): void => {
        if (value !== null) {
            void this.setAskButtonProvider(String(value))
        }
    }
    setAskButtonProvider = async (provider: string): Promise<void> => {
        if (
            provider !== '' &&
            provider !== 'codex' &&
            provider !== 'claude' &&
            provider !== 'grok'
        )
            return
        await this.runSettingsTask('aiRuntime', async () => {
            const currentPreference =
                this.getCurrentRouteSettings().aiChat.config
                    .externalAgentLaunchPreference
            await this.updateSettingConfig(SETTINGS_CONFIG.aiChat.id, {
                externalAgentLaunchPreference: provider
                    ? {
                          provider,
                          destination: currentPreference?.destination ?? 'web',
                      }
                    : null,
            })
            this.showSavedMessage()
        }).catch(() => undefined)
    }
    private refreshEntitlements = async (): Promise<void> => {
        let taskFailure:
            | {
                  error: unknown
              }
            | undefined
        await this.runSettingsTask('entitlementsRefresh', async () => {
            try {
                await this.deps.globalLogic.refreshEntitlementsOnce()
            } catch (error) {
                taskFailure = {
                    error,
                }
                throw error
            }
        }).then(() => {
            if (taskFailure) throw taskFailure.error
        })
    }
    showSavedMessage = () => {
        if (this.signal.aborted) return
        if (this.savedMessageTimeout) {
            clearTimeout(this.savedMessageTimeout)
        }
        this.setState({
            showSavedMessage: true,
        })
        this.savedMessageTimeout = setTimeout(() => {
            this.setState({
                showSavedMessage: false,
            })
            this.savedMessageTimeout = null
        }, 2000)
    }
    openSearchLink = (query: string) => {
        this.setState({
            searchLinkQuery: query,
        })
    }
    clearSearchLink = () => {
        this.setState({
            searchLinkQuery: null,
        })
    }
    setSearchQuery = (query: string) => {
        this.setState({
            searchQuery: query,
        })
    }
    private getEditableSocialLinks(
        user: Pick<ProfileEditSource, 'socialLinks'> | null,
    ): UserProfileSocialLinks {
        return {
            ...DEFAULT_USER_PROFILE_SOCIAL_LINKS,
            ...user?.socialLinks,
            other:
                user?.socialLinks?.other && user.socialLinks.other.length > 0
                    ? [...user.socialLinks.other]
                    : [''],
        }
    }
    private getSavedOtherSocialLinkCount(
        user: Pick<ProfileEditSource, 'socialLinks'> | null,
    ): number {
        return user?.socialLinks?.other?.length ?? 0
    }
    private getProfileEditSnapshotValues(
        snapshot: ProfileEditSnapshot,
    ): Omit<ProfileEditSnapshot, 'savedOtherSocialLinkCount'> {
        return {
            displayName: snapshot.displayName,
            bio: snapshot.bio,
            memexHandle: snapshot.memexHandle,
            twitterHandle: snapshot.twitterHandle,
            socialLinks: {
                ...snapshot.socialLinks,
                other: [...snapshot.socialLinks.other],
            },
        }
    }
    private getCurrentProfileEditSnapshotValues(): Omit<
        ProfileEditSnapshot,
        'savedOtherSocialLinkCount'
    > {
        return {
            displayName: this.state.editDisplayName,
            bio: this.state.editBio,
            memexHandle: this.state.editMemexHandle,
            twitterHandle: this.state.editTwitterHandle,
            socialLinks: {
                ...this.state.editSocialLinks,
                other: [...this.state.editSocialLinks.other],
            },
        }
    }
    private getCurrentProfileEditSnapshot(): ProfileEditSnapshot {
        return {
            ...this.getCurrentProfileEditSnapshotValues(),
            savedOtherSocialLinkCount: this.state.savedEditOtherSocialLinkCount,
        }
    }
    hasUnsavedProfileEdits = (): boolean => {
        if (!this.state.profileEditSnapshot) {
            return false
        }
        return (
            JSON.stringify(this.getCurrentProfileEditSnapshotValues()) !==
            JSON.stringify(
                this.getProfileEditSnapshotValues(
                    this.state.profileEditSnapshot,
                ),
            )
        )
    }
    discardUserProfileEdits = (): void => {
        const snapshot = this.state.profileEditSnapshot
        if (!snapshot) {
            return
        }
        this.setState({
            editDisplayName: snapshot.displayName,
            editBio: snapshot.bio,
            editMemexHandle: snapshot.memexHandle,
            editTwitterHandle: snapshot.twitterHandle,
            editSocialLinks: {
                ...snapshot.socialLinks,
                other: [...snapshot.socialLinks.other],
            },
            savedEditOtherSocialLinkCount: snapshot.savedOtherSocialLinkCount,
            memexHandleValidation: {
                isValid: true,
                message: null,
                issueKind: null,
                availabilityState: 'pristine',
            },
            profileEditError: null,
            updateUserProfileState: 'pristine',
        })
    }
    private mapPublicProfileToEditSource(
        profile: PublicUserProfile,
    ): ProfileEditSource {
        return {
            id: profile.userId,
            name: profile.name,
            bio: profile.bio,
            memexHandle: profile.socials.memex,
            twitterHandle: profile.socials.x_com,
            socialLinks: {
                website: profile.socials.website,
                facebook: profile.socials.facebook,
                reddit: profile.socials.reddit,
                tiktok: profile.socials.tiktok,
                instagram: profile.socials.instagram,
                substack: profile.socials.substack,
                youtube: profile.socials.youtube,
                other: profile.socials.other,
            },
        }
    }
    private applyProfileEditSource(user: ProfileEditSource | null): void {
        const editSocialLinks = this.getEditableSocialLinks(user)
        const profileEditSnapshot: ProfileEditSnapshot = {
            displayName: user?.name?.trim() ?? '',
            bio: user?.bio?.trim() ?? '',
            memexHandle: user?.memexHandle?.trim() ?? '',
            twitterHandle: user?.twitterHandle?.trim() ?? '',
            socialLinks: {
                ...editSocialLinks,
                other: [...editSocialLinks.other],
            },
            savedOtherSocialLinkCount: this.getSavedOtherSocialLinkCount(user),
        }
        this.setState({
            editDisplayName: profileEditSnapshot.displayName,
            editBio: profileEditSnapshot.bio,
            editMemexHandle: profileEditSnapshot.memexHandle,
            editTwitterHandle: profileEditSnapshot.twitterHandle,
            editSocialLinks,
            savedEditOtherSocialLinkCount:
                this.getSavedOtherSocialLinkCount(user),
            memexHandleValidation: {
                isValid: true,
                message: null,
                issueKind: null,
                availabilityState: 'pristine',
            },
            profileEditSnapshot,
            profileEditError: null,
            updateUserProfileState: 'pristine',
            uploadUserAvatarState: 'pristine',
            uploadUserBannerState: 'pristine',
            fetchXProfileState: 'pristine',
            unlinkXProfileState: 'pristine',
        })
    }
    beginUserProfileEdit = async (
        user: ProfileEditSource | null,
    ): Promise<void> => {
        const requestId = ++this.profileEditLoadRequestId
        this.applyProfileEditSource(user)
        this.setState({
            profileEditLoadState: 'running',
            profileEditLoadError: null,
        })
        const userProfileModule = this.deps.bgModules?.userProfile
        const fetchCurrentPublicProfile =
            userProfileModule?.fetchCurrentPublicProfile
        if (typeof fetchCurrentPublicProfile !== 'function') {
            this.setState({
                profileEditLoadState: 'success',
            })
            return
        }
        const fallbackSnapshot = JSON.stringify(
            this.getCurrentProfileEditSnapshot(),
        )
        const publicProfile = await fetchCurrentPublicProfile
            .call(userProfileModule)
            .catch((error) => {
                if (
                    this.signal.aborted ||
                    requestId !== this.profileEditLoadRequestId
                ) {
                    return null
                }
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'settings:load-public-profile-for-editing',
                        errorClass: 'yellow',
                    },
                })
                this.setState({
                    profileEditLoadState: 'error',
                    profileEditLoadError:
                        error instanceof Error ? error.message : String(error),
                })
                return null
            })
        if (this.signal.aborted || requestId !== this.profileEditLoadRequestId)
            return
        if (this.state.profileEditLoadState !== 'error') {
            this.setState({
                profileEditLoadState: 'success',
            })
        }
        if (
            publicProfile == null ||
            JSON.stringify(this.getCurrentProfileEditSnapshot()) !==
                fallbackSnapshot
        ) {
            return
        }
        this.deps.globalLogic.cachePublicUserProfile?.(publicProfile)
        this.applyProfileEditSource(
            this.mapPublicProfileToEditSource(publicProfile),
        )
    }
    setEditDisplayName = (displayName: string) => {
        this.setState({
            editDisplayName: displayName,
            profileEditError: null,
        })
    }
    setEditBio = (bio: string) => {
        this.setState({
            editBio: bio,
            profileEditError: null,
        })
    }
    setEditMemexHandle = (memexHandle: string) => {
        this.setState({
            editMemexHandle: memexHandle,
            memexHandleValidation: {
                isValid: false,
                message: 'Checking availability...',
                issueKind: null,
                availabilityState: 'running',
            },
            profileEditError: null,
        })
    }
    setMemexHandleValidation = (validation: MemexHandleValidationResult) => {
        this.setState({
            memexHandleValidation: validation,
        })
    }
    setEditSocialLink = (key: EditableSocialLinkKey, value: string) => {
        this.setState({
            editSocialLinks: {
                ...this.state.editSocialLinks,
                [key]: value,
            },
            profileEditError: null,
        })
    }
    setEditOtherSocialLink = (index: number, value: string) => {
        this.setState({
            editSocialLinks: {
                ...this.state.editSocialLinks,
                other: this.state.editSocialLinks.other.map(
                    (link, linkIndex) => (linkIndex === index ? value : link),
                ),
            },
            profileEditError: null,
        })
    }
    addEditOtherSocialLink = () => {
        this.setState({
            editSocialLinks: {
                ...this.state.editSocialLinks,
                other: [...this.state.editSocialLinks.other, ''],
            },
            profileEditError: null,
        })
    }
    removeEditOtherSocialLink = (index: number) => {
        const isSavedLink = index < this.state.savedEditOtherSocialLinkCount
        this.setState({
            editSocialLinks: {
                ...this.state.editSocialLinks,
                other: this.state.editSocialLinks.other.filter(
                    (_, linkIndex) => linkIndex !== index,
                ),
            },
            savedEditOtherSocialLinkCount: isSavedLink
                ? this.state.savedEditOtherSocialLinkCount - 1
                : this.state.savedEditOtherSocialLinkCount,
            profileEditError: null,
        })
    }
    private isLifetimePlan(): boolean {
        const currentPlanId =
            this.deps.globalLogic.state.user?.entitlements?.currentPlanId
        return isLifetimeBillingPlan(currentPlanId)
    }
    getMemexHandleEditError = (): string | null => {
        return (
            getMemexHandleProfileEditIssue({
                handle: this.state.editMemexHandle,
                isLifetimePlan: this.isLifetimePlan(),
            })?.message ?? null
        )
    }
    private async getMemexHandleAvailabilityError(): Promise<string | null> {
        const handle = this.state.editMemexHandle.trim()
        if (!handle) {
            return null
        }
        const savedHandle =
            this.state.profileEditSnapshot?.memexHandle.trim().toLowerCase() ??
            ''
        if (handle.toLowerCase() === savedHandle) {
            return null
        }
        try {
            const isAvailable =
                await this.deps.bgModules.userProfile.checkMemexHandleAvailability(
                    {
                        handle,
                        currentUserId:
                            this.deps.globalLogic.state.user?.id ?? null,
                    },
                )
            return isAvailable ? null : 'This handle is already taken.'
        } catch {
            return 'Could not verify handle availability.'
        }
    }
    saveUserProfile = async (options?: {
        requireDisplayName?: boolean
        requireDisplayNameError?: string
    }): Promise<boolean> => {
        if (this.state.updateUserProfileState === 'running') return false
        let didSave = false
        await this.executeTask('updateUserProfile', async () => {
            try {
                if (
                    options?.requireDisplayName &&
                    !this.state.editDisplayName.trim()
                ) {
                    throw new Error(
                        options.requireDisplayNameError ??
                            'Display name is required to share.',
                    )
                }
                const memexHandleError = this.getMemexHandleEditError()
                if (memexHandleError) throw new Error(memexHandleError)
                const availabilityError =
                    await this.getMemexHandleAvailabilityError()
                if (availabilityError) throw new Error(availabilityError)
                const userId = this.deps.globalLogic.state.user?.id
                const result =
                    await this.deps.bgModules.userProfile.updateUserProfile({
                        displayName: this.state.editDisplayName,
                        bio: this.state.editBio,
                        memexHandle: this.state.editMemexHandle,
                        socialLinks: this.state.editSocialLinks,
                    })
                if (result.user) {
                    this.deps.globalLogic.setCurrentUser(result.user)
                    this.deps.globalLogic.cachePublicUserProfile?.(
                        mapUserDocToPublicProfile(result.user),
                    )
                } else {
                    await this.deps.globalLogic.getCurrentUser?.()
                    if (userId) {
                        this.deps.globalLogic.clearPublicUserProfileCache?.(
                            userId,
                        )
                    }
                }
                this.setState({
                    profileEditSnapshot: this.getCurrentProfileEditSnapshot(),
                })
                this.showSavedMessage()
                didSave = true
            } catch (error) {
                const message =
                    error instanceof Error
                        ? error.message
                        : 'Failed to save profile'
                this.setState({
                    profileEditError: message,
                })
                throw new Error(message)
            }
        })
        return didSave
    }
    uploadUserAvatarFile = async (file: File) => {
        let taskFailure:
            | {
                  error: unknown
              }
            | undefined
        await this.runSettingsTask('uploadUserAvatar', async () => {
            try {
                const processedImage = await this.processUserProfileImage(
                    file,
                    {
                        maxDimension: USER_AVATAR_MAX_DIMENSION,
                        fallbackMaxBytes: USER_AVATAR_FALLBACK_MAX_BYTES,
                        outputName: 'avatar.webp',
                        imageLabel: 'Avatar',
                        fallbackError:
                            'Could not optimize profile picture. Choose an image under 600kb.',
                    },
                )
                await this.deps.bgModules.userProfile.uploadUserAvatar(
                    processedImage,
                )
                const user = this.deps.globalLogic.state.user
                const userId = user?.id
                if (userId) {
                    const avatarUrl = getMemexUserAvatarUrl(
                        userId,
                        this.deps.services.runtimeConfig,
                    )
                    await this.deps.bgModules.imageSupport.invalidateImage(
                        avatarUrl,
                    )
                }
                this.setState({
                    avatarRefreshKey: this.state.avatarRefreshKey + 1,
                })
                this.showSavedMessage()
            } catch (error) {
                taskFailure = {
                    error,
                }
                throw error
            }
        })
            .then(() => {
                if (taskFailure) throw taskFailure.error
            })
            .catch((error) => {
                this.setState({
                    profileEditError:
                        error instanceof Error
                            ? error.message
                            : 'Failed to upload profile picture',
                })
            })
    }
    uploadUserBannerFile = async (file: File) => {
        let taskFailure:
            | {
                  error: unknown
              }
            | undefined
        await this.runSettingsTask('uploadUserBanner', async () => {
            try {
                const processedImage = await this.processUserProfileImage(
                    file,
                    {
                        maxDimension: USER_BANNER_MAX_DIMENSION,
                        fallbackMaxBytes: USER_BANNER_FALLBACK_MAX_BYTES,
                        outputName: 'banner.webp',
                        imageLabel: 'Banner',
                        fallbackError:
                            'Could not optimize banner picture. Choose an image under 2mb.',
                    },
                )
                await this.deps.bgModules.userProfile.uploadUserBanner(
                    processedImage,
                )
                const user = this.deps.globalLogic.state.user
                const userId = user?.id
                if (userId) {
                    const bannerUrl = getMemexUserBannerUrl(
                        userId,
                        this.deps.services.runtimeConfig,
                    )
                    await this.deps.bgModules.imageSupport.invalidateImage(
                        bannerUrl,
                    )
                }
                this.setState({
                    bannerRefreshKey: this.state.bannerRefreshKey + 1,
                })
                this.showSavedMessage()
            } catch (error) {
                taskFailure = {
                    error,
                }
                throw error
            }
        })
            .then(() => {
                if (taskFailure) throw taskFailure.error
            })
            .catch((error) => {
                this.setState({
                    profileEditError:
                        error instanceof Error
                            ? error.message
                            : 'Failed to upload banner picture',
                })
            })
    }
    private async processUserProfileImage(
        file: File,
        policy: {
            maxDimension: number
            fallbackMaxBytes: number
            outputName: string
            imageLabel: string
            fallbackError: string
        },
    ): Promise<ProcessedUserAvatarImage> {
        try {
            const optimizedFile =
                await this.currentInputs.userProfileImageService.convertImage({
                    file,
                    maxDimension: policy.maxDimension,
                    outputName: policy.outputName,
                    imageLabel: policy.imageLabel,
                    mimeType: USER_PROFILE_WEBP_MIME_TYPE,
                })
            return {
                bytesBase64:
                    await this.currentInputs.userProfileImageService.readFileAsBase64(
                        optimizedFile,
                    ),
                mimeType: optimizedFile.type || USER_PROFILE_WEBP_MIME_TYPE,
            }
        } catch {
            if (file.size > policy.fallbackMaxBytes) {
                throw new Error(policy.fallbackError)
            }
            return {
                bytesBase64:
                    await this.currentInputs.userProfileImageService.readFileAsBase64(
                        file,
                    ),
                mimeType: file.type || 'application/octet-stream',
            }
        }
    }
    private requestLinkedXSession =
        async (): Promise<AuthSessionPayload | null> => {
            const requestId = generateUUID()
            const popupUrl = buildXLinkAuthRelayUrl(
                getMemexUrl('/dashboard'),
                requestId,
            )
            if (typeof window === 'undefined') {
                throw new Error('X account linking requires a browser window')
            }
            // The web page starts the link itself: only a sign-in its own
            // auth client started can return a session to it.
            const startUrl = new URL(getMemexUrl('/dashboard'))
            startUrl.searchParams.set(X_LINK_START_QUERY_PARAM, requestId)
            const popup = window.open(
                startUrl.href,
                'memex-auth',
                'popup,width=520,height=720',
            )
            if (!popup) {
                throw new Error('Failed to open X account linking window')
            }
            const relayOrigin = new URL(popupUrl).origin
            return new Promise<AuthSessionPayload>((resolve, reject) => {
                let pollId: number | null = null
                const cleanup = () => {
                    window.removeEventListener('message', handleMessage)
                    if (pollId != null) {
                        window.clearInterval(pollId)
                    }
                }
                const handleMessage = (event: MessageEvent) => {
                    if (
                        event.origin !== relayOrigin ||
                        event.data?.type !== 'MEMEX_AUTH_TOKEN' ||
                        event.data?.requestId !== requestId ||
                        !event.data.session
                    ) {
                        return
                    }
                    cleanup()
                    popup.close()
                    void this.deps.bgModules.auth
                        .loginWithToken(event.data.session)
                        .then(() => {
                            resolve(event.data.session as AuthSessionPayload)
                        })
                        .catch((error) => {
                            reject(
                                error instanceof Error
                                    ? error
                                    : new Error(String(error)),
                            )
                        })
                }
                window.addEventListener('message', handleMessage)
                pollId = window.setInterval(() => {
                    if (popup.closed) {
                        cleanup()
                        reject(new Error('X account linking window was closed'))
                        return
                    }
                    try {
                        const currentUrl = new URL(popup.location.href)
                        if (
                            currentUrl.origin !== relayOrigin ||
                            currentUrl.searchParams.get('requestId') !==
                                requestId
                        ) {
                            return
                        }
                        const callbackError =
                            currentUrl.searchParams.get('error_description') ||
                            currentUrl.searchParams.get('error')
                        if (callbackError) {
                            cleanup()
                            popup.close()
                            reject(new Error(callbackError))
                            return
                        }
                        cleanup()
                        popup.close()
                        void this.deps.bgModules.auth
                            .refreshIdToken()
                            .then((session) => {
                                const providerTokens =
                                    consumeOAuthRelayProviderTokenFromWindow({
                                        requestId,
                                        windowObject: popup,
                                    })
                                resolve(
                                    providerTokens?.providerToken
                                        ? {
                                              ...session,
                                              ...providerTokens,
                                          }
                                        : session,
                                )
                            })
                            .catch((error) => {
                                reject(
                                    error instanceof Error
                                        ? error
                                        : new Error(String(error)),
                                )
                            })
                    } catch {
                        // Ignore cross-origin provider pages until the popup
                        // returns to the Memex relay URL.
                    }
                }, HOSTED_X_LINK_POPUP_POLL_INTERVAL_MS)
            })
        }
    private getCurrentXProviderToken = async (): Promise<string | null> => {
        const existingSession = await this.deps.bgModules.auth
            .refreshIdToken()
            .catch(() => null)
        if (existingSession?.providerToken) {
            return existingSession.providerToken
        }
        return null
    }
    private resolveLinkedXProviderToken = async (): Promise<string | null> => {
        const linkedSession = await this.requestLinkedXSession()
        if (linkedSession?.providerToken) {
            return linkedSession.providerToken
        }
        const refreshedSession = await this.deps.bgModules.auth.refreshIdToken()
        if (refreshedSession.providerToken) {
            return refreshedSession.providerToken
        }
        return null
    }
    fetchProfileFromX = async () => {
        let taskFailure:
            | {
                  error: unknown
              }
            | undefined
        await this.runSettingsTask('fetchXProfile', async () => {
            try {
                const providerToken = await this.getCurrentXProviderToken()
                let result: Awaited<
                    ReturnType<
                        SettingsLogicDependencies['bgModules']['userProfile']['syncXProfile']
                    >
                >
                if (providerToken) {
                    result = await this.deps.bgModules.userProfile.syncXProfile(
                        {
                            providerToken,
                        },
                    )
                } else {
                    try {
                        result =
                            await this.deps.bgModules.userProfile.syncXProfile({
                                providerToken: null,
                            })
                    } catch (error) {
                        if (!isMissingLinkedXProfileMetadataError(error)) {
                            throw error
                        }
                        const linkedProviderToken =
                            await this.resolveLinkedXProviderToken()
                        result =
                            await this.deps.bgModules.userProfile.syncXProfile({
                                providerToken: linkedProviderToken,
                            })
                    }
                }
                const syncedDisplayName =
                    result.user?.twitterProfile?.displayName?.trim() || null
                this.setState({
                    ...(syncedDisplayName
                        ? {
                              editDisplayName: syncedDisplayName,
                          }
                        : {}),
                    editBio: result.profile.bio ?? '',
                    editTwitterHandle: result.profile.twitterHandle ?? '',
                })
                const userId = this.deps.globalLogic.state.user?.id
                if (result.profile.profileImageUrl && userId) {
                    await this.deps.bgModules.imageSupport.invalidateImage(
                        getMemexUserAvatarUrl(
                            userId,
                            this.deps.services.runtimeConfig,
                        ),
                    )
                    this.setState({
                        avatarRefreshKey: this.state.avatarRefreshKey + 1,
                    })
                }
                if (result.user) {
                    this.deps.globalLogic.setCurrentUser(result.user)
                    this.deps.globalLogic.cachePublicUserProfile?.(
                        mapUserDocToPublicProfile(result.user),
                    )
                } else {
                    await this.deps.globalLogic.getCurrentUser?.()
                    if (userId) {
                        this.deps.globalLogic.clearPublicUserProfileCache?.(
                            userId,
                        )
                    }
                }
                this.setState({
                    profileEditSnapshot: this.state.profileEditSnapshot
                        ? {
                              ...this.state.profileEditSnapshot,
                              ...(syncedDisplayName
                                  ? {
                                        displayName: syncedDisplayName,
                                    }
                                  : {}),
                              bio: result.profile.bio ?? '',
                              twitterHandle: result.profile.twitterHandle ?? '',
                          }
                        : this.getCurrentProfileEditSnapshot(),
                })
                this.showSavedMessage()
            } catch (error) {
                taskFailure = {
                    error,
                }
                throw error
            }
        })
            .then(() => {
                if (taskFailure) throw taskFailure.error
            })
            .catch((error) => {
                this.setState({
                    profileEditError: getProfileFromXErrorMessage(error),
                })
            })
    }
    unlinkProfileFromX = async () => {
        let taskFailure:
            | {
                  error: unknown
              }
            | undefined
        await this.runSettingsTask('unlinkXProfile', async () => {
            try {
                const result =
                    await this.deps.bgModules.userProfile.unlinkXProfile()
                const userId = this.deps.globalLogic.state.user?.id
                this.setState({
                    editTwitterHandle: '',
                    profileEditSnapshot: this.state.profileEditSnapshot
                        ? {
                              ...this.state.profileEditSnapshot,
                              twitterHandle: '',
                          }
                        : this.getCurrentProfileEditSnapshot(),
                    profileEditError: null,
                })
                if (result.user) {
                    this.deps.globalLogic.setCurrentUser(result.user)
                    this.deps.globalLogic.cachePublicUserProfile?.(
                        mapUserDocToPublicProfile(result.user),
                    )
                } else {
                    await this.deps.globalLogic.getCurrentUser?.()
                    if (userId) {
                        this.deps.globalLogic.clearPublicUserProfileCache?.(
                            userId,
                        )
                    }
                }
                this.showSavedMessage()
            } catch (error) {
                taskFailure = {
                    error,
                }
                throw error
            }
        })
            .then(() => {
                if (taskFailure) throw taskFailure.error
            })
            .catch((error) => {
                this.setState({
                    profileEditError:
                        error instanceof Error
                            ? error.message
                            : 'Failed to unlink X profile',
                })
            })
    }
    private handleUIEvent = (event: ExtUIEvent) => {
        if (event.type !== 'updateSettingsSearchQuery') {
            return
        }
        this.openSearchLink(event.searchQuery)
    }
    matchesSearch = (text: string, query?: string): boolean => {
        return matchesSettingsSearch(text, query ?? this.state.searchQuery)
    }
    setSettingEnabled = async (settingId: string, enabled: boolean) => {
        await this.mutateSettingConfig(settingId, {
            enabled,
        })
    }
    setHighlightColor = async (colorId: string, value: string) => {
        const settings = this.getCurrentRouteSettings()
        const colorsDict = settings.highlightColors.config.colors
        const numId = Number(colorId)
        if (!Number.isFinite(numId) || !colorsDict[numId]) {
            return
        }
        this.setState({
            settingsForSettingsRoute: {
                ...settings,
                highlightColors: {
                    ...settings.highlightColors,
                    config: {
                        ...settings.highlightColors.config,
                        colors: {
                            ...colorsDict,
                            [numId]: {
                                ...colorsDict[numId],
                                value,
                            },
                        },
                    },
                },
            },
        })
        this.currentInputs.events.emitDetached({
            type: 'highlightColorSettingChange',
        })
    }
    persistSettings = async () => {
        await this.runAtomicSettingsMutation(async () => {
            await this.updateSettingsForSettingsRoute(
                this.getCurrentRouteSettings(),
            )
        })
    }
    setDefaultHighlightColor = async (colorId: string) => {
        const parsed = Number(colorId)
        if (!Number.isFinite(parsed)) {
            return
        }
        await this.runAtomicSettingsMutation(async () => {
            await this.updateHighlightColorsConfig({
                defaultColor: parsed,
            })
        })
    }
    setSearchResultDateFormat = async (config: {
        shortDatePattern: string
        longDatePattern: string
    }) => {
        await this.mutateSettingConfig(
            SETTINGS_CONFIG.searchResultDateFormat.id,
            config,
        )
    }
    setAIChatOpenRouterApiKey = async (openRouterApiKey: string) => {
        try {
            let taskFailure:
                | {
                      error: unknown
                  }
                | undefined
            await this.runSettingsTask('updateOpenRouterKey', async () => {
                try {
                    this.setState({
                        openRouterKeyError: null,
                    })
                    const normalizedKey = openRouterApiKey.trim()
                    const currentMaskedKey =
                        this.deps.globalLogic.plugins.settings.state.settings?.aiChat.config.openRouterApiKeyStatus?.maskedKey?.trim()
                    if (normalizedKey === currentMaskedKey) {
                        this.showSavedMessage()
                        return
                    }
                    if (normalizedKey) {
                        const settings =
                            await this.deps.bgModules.settings.saveOpenRouterApiKey(
                                normalizedKey,
                            )
                        this.setState({
                            settingsForSettingsRoute: settings,
                        })
                    } else {
                        const settings =
                            await this.deps.bgModules.settings.removeOpenRouterApiKey()
                        this.setState({
                            settingsForSettingsRoute: settings,
                        })
                    }
                    this.showSavedMessage()
                } catch (error) {
                    taskFailure = {
                        error,
                    }
                    throw error
                }
            }).then(() => {
                if (taskFailure) throw taskFailure.error
            })
        } catch (error) {
            this.setState({
                openRouterKeyError:
                    error instanceof Error ? error.message : String(error),
            })
            throw error
        }
    }
    removeAIChatOpenRouterApiKey = async () => {
        let taskFailure:
            | {
                  error: unknown
              }
            | undefined
        await this.runSettingsTask('updateOpenRouterKey', async () => {
            try {
                this.setState({
                    openRouterKeyError: null,
                })
                const settings =
                    await this.deps.bgModules.settings.removeOpenRouterApiKey()
                this.setState({
                    settingsForSettingsRoute: settings,
                })
                this.showSavedMessage()
            } catch (error) {
                taskFailure = {
                    error,
                }
                throw error
            }
        }).then(() => {
            if (taskFailure) throw taskFailure.error
        })
    }
    refreshXDeveloperCredentialStatus = async (): Promise<void> => {
        return this.runSettingsTask('xDeveloperCredentialStatus', async () => {
            try {
                const credential =
                    await this.deps.bgModules.settings.getXDeveloperCredentialStatus()
                this.setState({
                    xDeveloperCredentialStatus: credential,
                    xDeveloperCredentialError: null,
                })
            } catch (error) {
                this.setState({
                    xDeveloperCredentialError:
                        error instanceof Error ? error.message : String(error),
                })
                throw error
            }
        })
    }
    private runXSyncAction = async (input: ManageXSyncInput): Promise<void> => {
        await this.runSettingsTask('xSync', async () => {
            const output = await this.deps.bgModules.settings.manageXSync(input)
            this.setState({
                xSyncStatus: output.status,
                ...(output.estimate
                    ? {
                          xSyncEstimate: output.estimate,
                      }
                    : {}),
            })
        }).catch(() => undefined)
    }

    // Finishes a connect that left for X and came back with provider tokens.
    refreshXSync = async (): Promise<void> => {
        const tokens =
            await this.deps.bgModules.auth.consumeXSyncConnectProviderToken()
        if (tokens?.providerToken && tokens.providerRefreshToken) {
            await this.runXSyncAction({
                action: 'connect',
                providerToken: tokens.providerToken,
                providerRefreshToken: tokens.providerRefreshToken,
            })
            return
        }
        if (tokens?.providerToken) {
            this.setState({
                xSyncError:
                    'X did not return a refresh token, so sync could not be connected.',
            })
        }
        await this.runXSyncAction({
            action: 'status',
        })
    }
    connectXSync = async (): Promise<void> => {
        const redirectUrl = new URL(window.location.href)
        redirectUrl.searchParams.set('xSyncConnect', '1')
        redirectUrl.searchParams.set(
            'xSyncConnectId',
            await this.deps.bgModules.auth.startXSyncConnect(),
        )
        await this.deps.bgModules.auth.linkOAuthIdentity('twitter', {
            scopes: getXSyncOAuthScopes(),
            redirectTo: redirectUrl.toString(),
        })
    }
    connectXSyncWithOwnKeys = () =>
        this.runXSyncAction({
            action: 'connect-own-keys',
        })
    disconnectXSync = () =>
        this.runXSyncAction({
            action: 'disconnect',
        })
    loadXSyncImportEstimate = () =>
        this.runXSyncAction({
            action: 'get-import-estimate',
        })
    startXSyncImport = (feeds: XSyncImportFeed[]) =>
        this.runXSyncAction({
            action: 'start-import',
            feeds,
        })
    saveXDeveloperCredentials = async (
        credentials: XDeveloperCredentialInput,
    ): Promise<void> => {
        try {
            let taskFailure:
                | {
                      error: unknown
                  }
                | undefined
            await this.runSettingsTask(
                'updateXDeveloperCredentials',
                async () => {
                    try {
                        this.setState({
                            xDeveloperCredentialError: null,
                        })
                        const credential =
                            await this.deps.bgModules.settings.saveXDeveloperCredentials(
                                credentials,
                            )
                        this.setState({
                            xDeveloperCredentialStatus: credential,
                        })
                        this.showSavedMessage()
                    } catch (error) {
                        taskFailure = {
                            error,
                        }
                        throw error
                    }
                },
            ).then(() => {
                if (taskFailure) throw taskFailure.error
            })
        } catch (error) {
            this.setState({
                xDeveloperCredentialError:
                    error instanceof Error ? error.message : String(error),
            })
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'x-developer-credentials-save-failed',
                    errorClass: 'yellow',
                },
            })
        }
    }
    removeXDeveloperCredentials = async (): Promise<void> => {
        try {
            let taskFailure:
                | {
                      error: unknown
                  }
                | undefined
            await this.runSettingsTask(
                'updateXDeveloperCredentials',
                async () => {
                    try {
                        this.setState({
                            xDeveloperCredentialError: null,
                        })
                        const credential =
                            await this.deps.bgModules.settings.removeXDeveloperCredentials()
                        this.setState({
                            xDeveloperCredentialStatus: credential,
                        })
                        this.showSavedMessage()
                    } catch (error) {
                        taskFailure = {
                            error,
                        }
                        throw error
                    }
                },
            ).then(() => {
                if (taskFailure) throw taskFailure.error
            })
        } catch (error) {
            this.setState({
                xDeveloperCredentialError:
                    error instanceof Error ? error.message : String(error),
            })
            throw error
        }
    }
    setAIChatMasterPrompt = async (masterPrompt: string) => {
        let taskFailure:
            | {
                  error: unknown
              }
            | undefined
        await this.runSettingsTask('updateMasterPrompt', async () => {
            try {
                const currentConfig =
                    this.getCurrentRouteSettings().aiChat.config ??
                    SETTINGS_CONFIG.aiChat.config
                const normalizedMasterPrompt =
                    masterPrompt.trim().length > 0 ? masterPrompt : ''
                await this.updateSettingConfig(SETTINGS_CONFIG.aiChat.id, {
                    ...currentConfig,
                    masterPrompt: normalizedMasterPrompt,
                })
                this.showSavedMessage()
            } catch (error) {
                taskFailure = {
                    error,
                }
                throw error
            }
        }).then(() => {
            if (taskFailure) throw taskFailure.error
        })
    }
    setXIntegrationEnabled = async (enabled: boolean) => {
        await this.mutateSettingConfig(SETTINGS_CONFIG.xIntegration.id, {
            enabled,
        })
    }
    setXIntegrationSaveTypeEnabled = async (
        saveType: TwitterSaveType,
        enabled: boolean,
    ) => {
        const didSave = await this.mutateSettingConfig(
            SETTINGS_CONFIG.xIntegration.id,
            {
                enabledSaveTypes: buildNextXIntegrationSaveTypes(
                    this.getCurrentRouteSettings(),
                    saveType,
                    enabled,
                ),
            },
        )
        if (didSave && this.state.xSyncStatus?.connected) {
            await this.runXSyncAction({
                action: 'settings-changed',
            })
        }
    }
    setInstagramIntegrationSaveTypeEnabled = async (
        saveType: InstagramSaveType,
        enabled: boolean,
    ) => {
        await this.mutateSettingConfig(
            SETTINGS_CONFIG.instagramIntegration.id,
            {
                enabledSaveTypes: buildNextInstagramIntegrationSaveTypes(
                    this.getCurrentRouteSettings(),
                    saveType,
                    enabled,
                ),
            },
        )
    }
    setTikTokIntegrationSaveTypeEnabled = async (
        saveType: TikTokSaveType,
        enabled: boolean,
    ) => {
        await this.mutateSettingConfig(SETTINGS_CONFIG.tiktokIntegration.id, {
            enabledSaveTypes: buildNextTikTokIntegrationSaveTypes(
                this.getCurrentRouteSettings(),
                saveType,
                enabled,
            ),
        })
    }
    setFacebookReelsIntegrationSaveTypeEnabled = async (
        saveType: FacebookReelSaveType,
        enabled: boolean,
    ) => {
        await this.mutateSettingConfig(
            SETTINGS_CONFIG.facebookReelsIntegration.id,
            {
                enabledSaveTypes: buildNextFacebookReelsIntegrationSaveTypes(
                    this.getCurrentRouteSettings(),
                    saveType,
                    enabled,
                ),
            },
        )
    }
    setYoutubeShortsIntegrationSaveTypeEnabled = (
        saveType: YoutubeShortsSaveType,
        enabled: boolean,
    ) =>
        Effect.runPromise(
            Effect.gen({ self: this }, function* () {
                yield* Effect.promise(() =>
                    this.mutateSettingConfig(
                        SETTINGS_CONFIG.youtubeShortsIntegration.id,
                        {
                            enabledSaveTypes:
                                buildNextYoutubeShortsIntegrationSaveTypes(
                                    this.getCurrentRouteSettings(),
                                    saveType,
                                    enabled,
                                ),
                        },
                    ),
                )
            }),
        )
    setBlocklist = async (settingId: string, blocklist: string[]) => {
        await this.mutateSettingConfig(settingId, {
            blocklist,
        })
    }
    saveBlocklist = async (settingId: string, blocklist: string[]) => {
        await this.setBlocklist(settingId, blocklist)
    }
    setFeatureFlagEnabled = async (flagId: FeatureFlagId, enabled: boolean) => {
        await this.mutateSettingConfig(SETTINGS_CONFIG.featureFlags.id, {
            [flagId]: enabled,
        })
    }
    saveHighlightColor = async (colorId: string, value: string) => {
        await this.runAtomicSettingsMutation(async () => {
            await this.updateHighlightColorsConfig({
                colorId,
                colorValue: value,
            })
        })
    }
    setShortcutActionEnabled = async (
        actionId: ShortcutActionId,
        enabled: boolean,
    ) => {
        const action = this.getCurrentRouteSettings().shortcuts.actions.find(
            (shortcutAction) => shortcutAction.id === actionId,
        )
        if (!action) {
            return
        }
        await this.mutateSettingConfig(action.id, {
            enabled,
            shortcut: action.config.shortcut,
        })
    }
    setShortcutActionShortcut = async (
        actionId: ShortcutActionId,
        shortcut: [string, string],
    ) => {
        const action = this.getCurrentRouteSettings().shortcuts.actions.find(
            (shortcutAction) => shortcutAction.id === actionId,
        )
        if (!action) {
            return
        }
        await this.mutateSettingConfig(action.id, {
            shortcut,
            enabled: action.config.enabled,
        })
    }
    setConfiguredSettingEnabled = (
        item: { id: string; config?: unknown } | undefined,
        enabled: boolean,
    ): void => {
        if (item?.config) {
            void this.setSettingEnabled(item.id, enabled)
        }
    }
    selectSidebarTriggerPosition = (value: string | null): void => {
        if (value === 'top' || value === 'bottom') {
            void this.setSidebarTriggerPosition(value)
        }
    }
    selectSidebarTriggerSize = (value: string | null): void => {
        if (value === 'small' || value === 'medium' || value === 'large') {
            void this.setSidebarTriggerSize(value)
        }
    }
    selectSidebarMode = (value: string | null): void => {
        if (value === 'sideBySide' || value === 'overlay') {
            void this.setSidebarMode(value)
        }
    }
    setSidebarWidthFromInput = (nextValue: string): void => {
        const value = Number(nextValue)
        if (Number.isFinite(value) && value > 0) {
            void this.setSidebarWidth(value)
        }
    }
    setSidebarTriggerPosition = async (position: 'top' | 'bottom') => {
        await this.mutateSettingConfig('sidebarTrigger', {
            position,
        })
    }
    setSidebarTriggerSize = async (size: 'small' | 'medium' | 'large') => {
        await this.mutateSettingConfig('sidebarTrigger', {
            size,
        })
    }
    setSidebarMode = async (mode: 'sideBySide' | 'overlay') => {
        await this.mutateSettingConfig('sidebarMode', {
            mode,
        })
    }
    setSidebarWidth = async (width: number) => {
        await this.mutateSettingConfig('sidebarMode', {
            sidebarWidth: width,
        })
    }
    showDeleteAccountConfirmation = () => {
        this.setState({
            showDeleteAccountConfirmation: true,
        })
    }
    focusDeleteAccountConfirmationInput = (
        element: HTMLInputElement | null,
    ) => {
        element?.focus()
    }
    hideDeleteAccountConfirmation = () => {
        this.setState({
            showDeleteAccountConfirmation: false,
            deleteAccountConfirmationText: '',
            deleteAccountState: 'pristine',
            deleteAccountError: null,
        })
    }
    setDeleteAccountConfirmationText = (text: string) => {
        this.setState({
            deleteAccountConfirmationText: text,
        })
    }
    /** Escape closes the confirmation unless the deletion is running. */
    handleDeleteAccountConfirmationKeyDown = (event: {
        key: string
        defaultPrevented: boolean
        nativeEvent: { isComposing: boolean }
        stopPropagation(): void
        preventDefault(): void
    }): void => {
        event.stopPropagation()
        if (event.defaultPrevented || event.nativeEvent.isComposing) return
        if (event.key === 'Escape') {
            event.preventDefault()
            if (this.state.deleteAccountState !== 'running') {
                this.hideDeleteAccountConfirmation()
            }
        }
    }
    confirmDeleteAccount = async (): Promise<void> => {
        try {
            await this.deleteAccount()
        } catch (error) {
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'settings-delete-account',
                    errorClass: 'yellow',
                },
            })
        }
    }
    deleteAccount = async () => {
        if (this.state.deleteAccountState === 'running') return
        if (this.state.deleteAccountConfirmationText !== 'Delete') {
            return
        }
        let taskFailure:
            | {
                  error: unknown
              }
            | undefined
        await this.runSettingsTask('deleteAccount', async () => {
            try {
                await this.deps.bgModules.auth.deleteAccount()
                try {
                    await this.deps.bgModules.settings.uninstallSelf()
                } catch (error) {
                    this.deps.services.logger.warn(
                        'Extension self-uninstall failed',
                        { error },
                    )
                }
                try {
                    await this.deps.bgModules.settings.clearLocalAuthToken()
                } catch (error) {
                    this.deps.services.logger.warn(
                        'Failed to clear local auth token',
                        { error },
                    )
                }
            } catch (error) {
                taskFailure = {
                    error,
                }
                throw error
            }
        }).then(() => {
            if (taskFailure) throw taskFailure.error
        })
        window.location.assign(getMemexUrl('/auth'))
    }
    generateMcpApiKey = async () => {
        await this.runSettingsTask('generateMcpApiKey', async () => {
            try {
                const { apiKey } =
                    await this.deps.bgModules.settings.generateMcpApiKey()
                this.setState({
                    revealedMcpApiKey: apiKey,
                })
                await this.loadSensitiveSettingHints()
                await this.loadSettingsForSettingsRoute()
                const settings = this.getCurrentRouteSettings()
                this.setState({
                    settingsForSettingsRoute: {
                        ...settings,
                        mcpServer: {
                            ...settings.mcpServer,
                            config: {
                                ...settings.mcpServer.config,
                                apiKey,
                            },
                        },
                    },
                })
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'settings-generate-mcp-key',
                        errorClass: 'yellow',
                    },
                })
                throw error
            }
        }).catch(() => {
            // The task reports the failure beside the API key.
        })
    }
    /** Syncs once Kindle import is set up, otherwise starts the setup. */
    syncOrSetUpKindleImport = (hasKindleImportActivated: boolean): void => {
        void (hasKindleImportActivated
            ? this.manualSyncKindleImport()
            : this.setUpKindleImport())
    }
    manualSyncKindleImport = async () => {
        try {
            let taskFailure:
                | {
                      error: unknown
                  }
                | undefined
            await this.runSettingsTask('kindleManualSync', async () => {
                try {
                    await forceKindleImportSync({
                        bgModules: this.deps.bgModules,
                        bridgeService: this.deps.services.kindleImportBridge,
                    })
                } catch (error) {
                    taskFailure = {
                        error,
                    }
                    throw error
                }
            }).then(() => {
                if (taskFailure) throw taskFailure.error
            })
        } catch (error) {
            this.setState({
                kindleManualSyncError:
                    error instanceof Error
                        ? error.message
                        : 'Failed to sync Kindle highlights',
            })
        }
    }
    setUpKindleImport = async () => {
        try {
            let taskFailure:
                | {
                      error: unknown
                  }
                | undefined
            await this.runSettingsTask('kindleManualSync', async () => {
                try {
                    const settings = this.getCurrentRouteSettings()
                    const config = settings.kindleImport.config
                    await startKindleImportLoginFlow({
                        bgModules: this.deps.bgModules,
                        bridgeService: this.deps.services.kindleImportBridge,
                        marketplaceDomain:
                            config.marketplaceDomain ?? undefined,
                        syncsPerDay: config.syncsPerDay,
                    })
                } catch (error) {
                    taskFailure = {
                        error,
                    }
                    throw error
                }
            }).then(() => {
                if (taskFailure) throw taskFailure.error
            })
        } catch (error) {
            this.setState({
                kindleManualSyncError:
                    error instanceof Error
                        ? error.message
                        : 'Failed to start Kindle setup',
            })
        }
    }
    restorePurchase = async () => {
        await this.executeTask('restorePurchase', async () => {
            this.setState({
                restorePurchaseResult: null,
            })
            let restoreFailure: string | null = null
            try {
                const nativeResult = await requestRestorePurchaseFlow({
                    source: RESTORE_PURCHASE_SOURCE,
                })
                const result =
                    nativeResult.outcome === 'error'
                        ? nativeResult
                        : {
                              ...nativeResult,
                              ...(await this.deps.bgModules.entitlements.restoreIOSPurchase()),
                          }
                this.setState({
                    restorePurchaseResult: result,
                })
                if (result.outcome === 'error') {
                    restoreFailure =
                        result.error ?? 'Could not restore purchase.'
                }
            } catch (error) {
                this.setState({
                    restorePurchaseResult: {
                        requestId: 'restore-purchase-error',
                        source: RESTORE_PURCHASE_SOURCE,
                        outcome: 'error',
                        error:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    },
                })
                throw error
            }
            if (restoreFailure != null) throw new Error(restoreFailure)
        })
    }
}

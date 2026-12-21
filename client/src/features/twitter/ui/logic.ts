import { Logic } from '@app/common/features/core/logic/logic'
import type { EventEmitter } from '@app/common/features/core/events/event-emitter'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { SETTINGS_CONFIG } from '@app/common/features/users/types'
import type { TwitterSaveType } from '@app/common/features/page-interactions/types'
import type { OnboardingSubstepId } from '@app/common/features/onboarding/types'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import type { XSyncSettingsStatus } from '@/features/settings/types'
import type { ExtUIEvent } from '@/ui-scripts/types'

const ONBOARDING_SUBSTEP_BY_SAVE_TYPE: Partial<
    Record<TwitterSaveType, OnboardingSubstepId>
> = {
    like: 'like-tweet',
    bookmark: 'bookmark-tweet',
    retweet: 'retweet-tweet',
}

export interface TwitterInteractionLogicDependencies {
    isOnboardingTwitterUrl(url: string): boolean
    bgModules: Pick<
        BackgroundModuleRemoteInterfaces,
        'auth' | 'errorHandling' | 'pageInteractions'
    >
}

export interface TwitterInteractionLogicState {}

export class TwitterInteractionLogic extends Logic<
    TwitterInteractionLogicDependencies,
    TwitterInteractionLogicState,
    ExtUIEvent
> {
    private notificationEvents: EventEmitter<ExtUIEvent> | undefined

    constructor(deps: TwitterInteractionLogicDependencies) {
        super({
            deps,
            initialState: {},
        })
    }

    attachEvents(events: EventEmitter<ExtUIEvent>): void {
        this.notificationEvents = events
    }

    private completeOnboardingSubstep(params: {
        url: string
        saveType: TwitterSaveType
    }): void {
        const substepId = ONBOARDING_SUBSTEP_BY_SAVE_TYPE[params.saveType]
        if (substepId && this.deps.isOnboardingTwitterUrl(params.url)) {
            this.notificationEvents?.emitDetached({
                type: 'onboarding_completeSubsteps',
                substepIds: [substepId],
            })
        }
    }

    async saveTweetViaInteraction(params: {
        url: string
        saveType: TwitterSaveType
        xSyncStatus?: XSyncSettingsStatus
    }): Promise<void> {
        const { saveType } = params
        if (
            saveType !== 'like' &&
            saveType !== 'bookmark' &&
            saveType !== 'retweet'
        ) {
            return
        }

        const saveRequest = { id: generateUUID(), url: params.url }
        try {
            const user = await this.deps.bgModules.auth.getCachedCurrentUser()
            const settings = user?.settings
            const integration = settings?.xIntegration?.config
            const defaults = SETTINGS_CONFIG.xIntegration.config
            if (
                !(integration?.enabled ?? defaults.enabled) ||
                !(
                    integration?.enabledSaveTypes ?? defaults.enabledSaveTypes
                ).includes(saveType)
            ) {
                return
            }
            const syncStatus = params.xSyncStatus
            if (syncStatus) {
                if (syncStatus.state === 'signed-out') return
                if (
                    syncStatus.state === 'error' ||
                    (user && user.id !== syncStatus.userId)
                ) {
                    this.notificationEvents?.emitDetached({
                        type: 'showError',
                        errorCategory: 'red',
                        message:
                            'Could not confirm X sync status. Reload this X tab and try again.',
                    })
                    return
                }
                if (syncStatus.status.connected) {
                    this.completeOnboardingSubstep(params)
                    return
                }
            }

            this.notificationEvents?.emitDetached({
                type: 'showSaveNotification',
                notificationType: 'tweet',
                status: 'saving',
                saveRequest,
            })
            const receipt =
                await this.deps.bgModules.pageInteractions.saveTweetFromFeed({
                    url: params.url,
                    saveType,
                })
            this.notificationEvents?.emitDetached({
                type: 'showSaveNotification',
                notificationType: 'tweet',
                status: 'success',
                saveRequest: {
                    ...saveRequest,
                    processingRequestId: receipt.processingRequestId,
                },
            })
            this.completeOnboardingSubstep(params)
        } catch (error) {
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'save-tweet-via-interaction',
                    errorClass: 'red',
                },
            })
            const message =
                error instanceof Error ? error.message : String(error)
            this.notificationEvents?.emitDetached({
                type: 'showSaveNotification',
                notificationType: 'tweet',
                status: 'error',
                saveRequest,
            })
            this.notificationEvents?.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message: `Error saving tweet (${params.saveType}): ${message}`,
            })
            throw error
        }
    }
}

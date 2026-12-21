import { Logic } from '@app/common/features/core/logic/logic'
import type { EventEmitter } from '@app/common/features/core/events/event-emitter'
import { generateUUID } from '@app/common/utils/generate-uuid'
import {
    isInstagramSaveType,
    type InstagramSaveType,
} from '@app/common/features/page-interactions/constants'
import {
    SETTINGS_CONFIG,
    type UserSettings,
} from '@app/common/features/users/types'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import type { ExtUIEvent } from '@/ui-scripts/types'

export interface InstagramInteractionLogicDependencies {
    bgModules: Pick<
        BackgroundModuleRemoteInterfaces,
        'pageInteractions' | 'settings'
    >
}

export interface InstagramInteractionLogicState {}

export class InstagramInteractionLogic extends Logic<
    InstagramInteractionLogicDependencies,
    InstagramInteractionLogicState,
    ExtUIEvent
> {
    private notificationEvents: EventEmitter<ExtUIEvent> | undefined

    constructor(deps: InstagramInteractionLogicDependencies) {
        super({
            deps,
            initialState: {},
        })
    }

    attachEvents(events: EventEmitter<ExtUIEvent>): void {
        this.notificationEvents = events
    }

    private getDefaultEnabledSaveTypes(): InstagramSaveType[] {
        return [...SETTINGS_CONFIG.instagramIntegration.config.enabledSaveTypes]
    }

    private resolveEnabledSaveTypes(
        settings: Pick<UserSettings, 'instagramIntegration'> | null | undefined,
    ): InstagramSaveType[] {
        const enabledSaveTypes =
            settings?.instagramIntegration?.config?.enabledSaveTypes
        if (!Array.isArray(enabledSaveTypes)) {
            return this.getDefaultEnabledSaveTypes()
        }

        return Array.from(new Set(enabledSaveTypes.filter(isInstagramSaveType)))
    }

    async saveInstagramViaInteraction(params: {
        url: string
        saveType: InstagramSaveType
    }): Promise<void> {
        const enabledSaveTypes = this.resolveEnabledSaveTypes(
            await this.deps.bgModules.settings.getSettingsForSettingsRoute(),
        )

        if (!enabledSaveTypes.includes(params.saveType)) {
            return
        }

        const saveRequest = { id: generateUUID(), url: params.url }
        this.notificationEvents?.emitDetached({
            type: 'showSaveNotification',
            notificationType: 'instagram',
            status: 'saving',
            saveRequest,
        })

        try {
            const entity =
                await this.deps.bgModules.pageInteractions.saveContentEntity({
                    data: {
                        url: params.url,
                    },
                })
            this.notificationEvents?.emitDetached({
                type: 'showSaveNotification',
                notificationType: 'instagram',
                status: 'success',
                saveRequest: { ...saveRequest, entity },
            })
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error)
            this.notificationEvents?.emitDetached({
                type: 'showSaveNotification',
                notificationType: 'instagram',
                status: 'error',
                saveRequest,
            })
            this.notificationEvents?.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message: `Error saving Instagram post (${params.saveType}): ${message}`,
            })
            throw error
        }
    }
}

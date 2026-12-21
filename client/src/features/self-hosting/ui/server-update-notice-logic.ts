import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type { ExtUIContextType } from '@/ui-scripts/types'
import {
    MEMEX_SERVER_UPDATE_NOTICE_MESSAGE,
    type MemexServerUpdateNoticeMessage,
    type MemexServerUpdateNoticeResponse,
} from '../extension/server-update-messages'

type Dependencies = {
    bgModules: Pick<ExtUIContextType['bgModules'], 'errorHandling'>
}

export interface ServerUpdateNoticeLogicState {
    /** The active self-hosted server needs an update for this extension. */
    required: boolean
    /** The signed-in user is an instance admin and may start the update. */
    isAdmin: boolean
    /** The extension has a session; false asks the user to sign in. */
    signedIn: boolean
    openSettingsState: TaskState
    openSettingsError: string | null
}

async function sendNoticeMessage(
    message: MemexServerUpdateNoticeMessage,
): Promise<MemexServerUpdateNoticeResponse & { ok: true }> {
    const response = (await chrome.runtime.sendMessage(
        message,
    )) as MemexServerUpdateNoticeResponse | null
    if (!response?.ok) {
        throw new Error(
            response?.error ?? 'The Memex extension did not respond',
        )
    }
    return response
}

/**
 * Tells the in-page UI that the server needs an update. The page can reach
 * this UI, so its button only opens the extension's settings page, where the
 * admin confirms the update.
 */
export class ServerUpdateNoticeLogic extends Logic<
    Dependencies,
    ServerUpdateNoticeLogicState
> {
    constructor(deps: Dependencies) {
        super({
            deps,
            initialState: {
                required: false,
                isAdmin: false,
                signedIn: false,
                openSettingsState: 'pristine',
                openSettingsError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        // Only the extension has a background that follows the server.
        if (typeof chrome === 'undefined' || !chrome.runtime?.id) return
        const signal = this.signal
        try {
            const response = await sendNoticeMessage({
                type: MEMEX_SERVER_UPDATE_NOTICE_MESSAGE,
                action: 'status',
            })
            if (signal.aborted) return
            this.setState({
                required: response.required === true,
                isAdmin: response.isAdmin === true,
                signedIn: response.signedIn === true,
            })
        } catch (error) {
            if (signal.aborted) return
            this.captureError(error, 'self-hosting:server-update-notice')
        }
    }

    openSettings = async (): Promise<void> => {
        await this.executeTask('openSettings', async () => {
            try {
                await sendNoticeMessage({
                    type: MEMEX_SERVER_UPDATE_NOTICE_MESSAGE,
                    action: 'open-settings',
                })
            } catch (error) {
                this.captureError(
                    error,
                    'self-hosting:server-update-open-settings',
                )
                throw error
            }
        })
    }

    private captureError(error: unknown, context: string): void {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: { context, errorClass: 'yellow' },
        })
    }
}

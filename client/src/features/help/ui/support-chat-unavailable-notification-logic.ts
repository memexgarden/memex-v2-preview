import { Logic } from '@app/common/features/core/logic/logic'
import { toastManager } from '@/features/core/ui/coss/toast'
import {
    FEATUREBASE_SUPPORT_CHAT_UNAVAILABLE_EVENT,
    type FeaturebaseSupportChatUnavailableDetail,
} from '../utils/open-featurebase-chat'

const SUPPORT_CHAT_UNAVAILABLE_TOAST_ID = 'support-chat-unavailable'

export class SupportChatUnavailableNotificationLogic extends Logic<
    Record<string, never>,
    Record<string, never>
> {
    constructor(deps: Record<string, never>) {
        super({
            deps,
            initialState: {},
        })
    }

    protected async onInitialize(): Promise<void> {
        window.addEventListener(
            FEATUREBASE_SUPPORT_CHAT_UNAVAILABLE_EVENT,
            this.handleUnavailable,
            { signal: this.signal },
        )
    }

    protected async onCleanup(): Promise<void> {
        window.removeEventListener(
            FEATUREBASE_SUPPORT_CHAT_UNAVAILABLE_EVENT,
            this.handleUnavailable,
        )
    }

    private openHelpCenter(helpCenterUrl: string): void {
        window.open(helpCenterUrl, '_blank', 'noopener,noreferrer')
    }

    private handleUnavailable = (event: Event): void => {
        const { helpCenterUrl } = (
            event as CustomEvent<FeaturebaseSupportChatUnavailableDetail>
        ).detail
        toastManager.close(SUPPORT_CHAT_UNAVAILABLE_TOAST_ID)
        toastManager.add({
            id: SUPPORT_CHAT_UNAVAILABLE_TOAST_ID,
            type: 'error',
            title: 'Support chat couldn’t load',
            description:
                'Try disabling any ad or privacy blocker for Memex, then try again, or continue in the Help Center.',
            timeout: 0,
            actionProps: {
                children: 'Help Center',
                onClick: () => {
                    toastManager.close(SUPPORT_CHAT_UNAVAILABLE_TOAST_ID)
                    this.openHelpCenter(helpCenterUrl)
                },
            },
        })
    }
}

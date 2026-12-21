import type React from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import { SupportChatUnavailableNotificationLogic } from './support-chat-unavailable-notification-logic'

/** Listens for a failed support chat open and shows it as a toast. */
export const SupportChatUnavailableNotification: React.FC = () => {
    useLogic({
        LogicClass: SupportChatUnavailableNotificationLogic,
        deps: {},
    })
    return null
}

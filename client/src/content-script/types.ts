import type { JSONContent } from '@tiptap/core'
import type { ContentScriptEvent } from './events'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { PageContent } from '@/features/page-interactions/types'
import type {
    PageEntity,
    SubstackPostEntity,
} from '@app/common/features/page-interactions/types'
import type { RemotelyCallableInterface } from '@/features/web-extension-rpc/stateful-logic/types'
import type { ContentScriptGlobalUILogic } from '@/features/global-ui-state/ui/content-script-logic'
import type { UsageEntitlement } from '@app/common/features/entitlements/storage/types'

import type { ContentScriptServices } from '@/services/content-script/types'

import type { TaskState } from '@app/common/features/core/logic/logic'

export interface CSContextType extends ExtUIContextType<
    ContentScriptGlobalUILogic,
    ContentScriptServices
> {
    shadowRoot?: ShadowRoot
}

export interface ContentScriptRemoteInterface extends RemotelyCallableInterface<ContentScriptEvent> {
    auth: {
        setCurrentUserEntitlements(
            entitlements: UsageEntitlement | null,
        ): Promise<void>
    }
    lifecycle: {
        unload(options: {
            newVersion?: string
            canReinject?: boolean
        }): Promise<{ status: 'unloaded' }>
        checkLoaded(): Promise<{ status: 'loaded' }>
    }
    contentExtraction: {
        getCurrentPageData(): Promise<Partial<PageEntity | SubstackPostEntity>>
        extractPageContent(): Promise<PageContent>
    }
    navigation: {
        handleUrlChanged(options: {
            url: string
            wasSPAUpdate?: boolean
        }): Promise<void>
    }
    ui: {
        anchorAndScrollToSelector(options: { contentId: string }): Promise<void>
        openSidebar(options: {
            tab?: 'notes' | 'summarize' | 'search' | 'settings' | 'help'
            forceOpen: boolean
            showPlaceholder?: boolean
            threadId?: string
            messageId?: number
        }): Promise<void>
        toggleSidebar(options: {
            tab?: 'notes' | 'summarize' | 'search' | 'settings' | 'help'
            forceOpen: boolean
            showPlaceholder?: boolean
            threadId?: string
            messageId?: number
        }): Promise<void>
    }
    notes: {
        getNotesLoadState(options: { contentId: string }): Promise<TaskState>
        loadThreadMessageSelectors(options: { threadId: string }): Promise<void>
    }
    contextMenu: {
        addHighlight(): Promise<void>
        addNote(): Promise<void>
        askAI(): Promise<void>
        saveImage(params: { imageUrl: string }): Promise<void>
    }
}
export interface UnsavedState {
    editors: Record<string, JSONContent>
    sidebar?: {
        tab?: 'notes' | 'summarize' | 'search' | 'settings' | 'help'
        mode: string
        displayMode: 'overlay' | 'sidepanel'
        width?: number
    }
    aiChat?: {
        threadId?: string
    }
}

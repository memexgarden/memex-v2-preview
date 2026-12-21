import type { BackgroundModuleRemoteInterface } from '@/background-worker/common'

export interface WebExtensionBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<WebExtensionBackgroundEvents> {
    openOptionsPage(args?: {
        queryParameters?: Record<string, string>
        hash?: string
    }): Promise<void>
    openTab(args: { url: string }): Promise<void>
    notifyWhenCustomElementDefined(args: {
        tagName: string
        eventName: string
    }): Promise<void>
}

export interface WebExtensionBackgroundState {}

export type WebExtensionBackgroundEvents = {
    openOptionsPage: {
        queryParameters?: Record<string, string>
        hash?: string
    }
    openTab: {
        url: string
    }
}

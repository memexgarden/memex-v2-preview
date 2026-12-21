import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type { BackgroundModuleDeps } from '@/background-worker/common'
import type { PageElementServiceInterface } from '../services/page-element-service'
import type { WebExtensionNavigationServiceInterface } from '../services/web-extension-navigation-service'
import type {
    WebExtensionBackgroundEvents,
    WebExtensionBackgroundRemoteInterface,
    WebExtensionBackgroundState,
} from './types'

export interface Deps extends BackgroundModuleDeps {
    navigationService: WebExtensionNavigationServiceInterface
    pageElementService: PageElementServiceInterface
}

export class WebExtensionBackground extends LogicWithRPC<
    Deps,
    WebExtensionBackgroundState,
    WebExtensionBackgroundEvents,
    WebExtensionBackgroundRemoteInterface
> {
    remoteInterface: WebExtensionBackgroundRemoteInterface = {
        events: this.events,
        openOptionsPage: (args) => this.openOptionsPage(args),
        openTab: (args) => this.openTab(args),
        notifyWhenCustomElementDefined: (args) =>
            this.notifyWhenCustomElementDefined(args),
    }

    constructor(deps: Deps) {
        super({ deps, initialState: {} })
    }

    openOptionsPage: WebExtensionBackgroundRemoteInterface['openOptionsPage'] =
        async (args) => {
            let url = this.deps.navigationService.getRuntimeUrl('options.html')

            if (args?.queryParameters) {
                const params = new URLSearchParams(args.queryParameters)
                url += `?${params.toString()}`
            }

            if (args?.hash) {
                url += `#${args.hash}`
            }

            await this.deps.navigationService.openTab(url)
        }

    openTab: WebExtensionBackgroundRemoteInterface['openTab'] = async ({
        url,
    }) => {
        await this.deps.navigationService.openTab(url)
    }

    notifyWhenCustomElementDefined: WebExtensionBackgroundRemoteInterface['notifyWhenCustomElementDefined'] =
        async (args) => {
            const tabId = this.rpcContext?.callingTabId
            if (tabId == null) {
                throw new Error(
                    'Custom element notification requires a calling tab',
                )
            }
            await this.deps.pageElementService.notifyWhenCustomElementDefined({
                ...args,
                tabId,
            })
        }
}

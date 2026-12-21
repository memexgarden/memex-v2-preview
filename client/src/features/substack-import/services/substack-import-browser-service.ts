import { SUBSTACK_IMPORT_START_MESSAGE_TYPE } from '../messages'
import type { SubstackImportBrowserServiceInterface } from './types'

export class SubstackImportBrowserService implements SubstackImportBrowserServiceInterface {
    constructor(
        private readonly deps: {
            webExtension: Pick<
                typeof chrome,
                'runtime' | 'permissions' | 'windows' | 'tabs' | 'scripting'
            >
            isTrustedSender: (sender: chrome.runtime.MessageSender) => boolean
        },
    ) {}

    listenForStartImport(
        listener: Parameters<
            SubstackImportBrowserServiceInterface['listenForStartImport']
        >[0],
    ): () => void {
        const event = this.deps.webExtension.runtime.onMessage
        const onMessage: Parameters<typeof event.addListener>[0] = (
            message,
            sender,
            sendResponse,
        ) => {
            if (message?.type !== SUBSTACK_IMPORT_START_MESSAGE_TYPE) {
                return false
            }
            if (!this.deps.isTrustedSender(sender)) {
                sendResponse({
                    status: 'error',
                    message: 'Sender is not a configured Memex instance',
                })
                return false
            }
            return listener(message, sendResponse)
        }

        event?.addListener(onMessage)
        return () => event?.removeListener(onMessage)
    }

    hasHostPermission(origin: string): Promise<boolean> {
        return this.deps.webExtension.permissions.contains({
            origins: [origin],
        })
    }

    requestHostPermission(origin: string): Promise<boolean> {
        return this.deps.webExtension.permissions.request({ origins: [origin] })
    }

    async extractHtmlFromPopup(url: string): Promise<string | null> {
        const created = await this.deps.webExtension.windows.create({
            url,
            type: 'popup',
            focused: false,
            width: 960,
            height: 900,
        })
        if (!created) {
            return null
        }
        try {
            const tabId = created.tabs?.[0]?.id
            if (tabId == null) return null

            await new Promise<void>((resolve) => {
                const listener = (
                    updatedTabId: number,
                    changeInfo: { status?: string },
                ) => {
                    if (
                        updatedTabId !== tabId ||
                        changeInfo.status !== 'complete'
                    ) {
                        return
                    }
                    globalThis.clearTimeout(timeout)
                    this.deps.webExtension.tabs.onUpdated.removeListener(
                        listener,
                    )
                    resolve()
                }
                const timeout = globalThis.setTimeout(() => {
                    this.deps.webExtension.tabs.onUpdated.removeListener(
                        listener,
                    )
                    resolve()
                }, 30_000)
                this.deps.webExtension.tabs.onUpdated.addListener(listener)
            })

            const [result] =
                await this.deps.webExtension.scripting.executeScript({
                    target: { tabId },
                    func: () => document.documentElement.outerHTML,
                })
            return typeof result?.result === 'string' ? result.result : null
        } finally {
            if (created.id != null) {
                await this.deps.webExtension.windows
                    .remove(created.id)
                    .catch(() => undefined)
            }
        }
    }
}

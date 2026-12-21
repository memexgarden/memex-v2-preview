import type { PageHelperBrowserServiceInterface } from '../page-helper/types'

export class PageHelperBrowserService implements PageHelperBrowserServiceInterface {
    constructor(private readonly pageWindow: Window) {}

    async notifyWhenCustomElementDefined({
        tagName,
        eventName,
    }: Parameters<
        PageHelperBrowserServiceInterface['notifyWhenCustomElementDefined']
    >[0]): Promise<void> {
        void this.pageWindow.customElements.whenDefined(tagName).then(() => {
            this.pageWindow.requestAnimationFrame(() => {
                this.pageWindow.document.dispatchEvent(new Event(eventName))
            })
        })
    }

    // "Open" from a site button navigates the website view.
    async openTab({ url }: { url: string }): Promise<void> {
        this.pageWindow.location.assign(url)
    }
}

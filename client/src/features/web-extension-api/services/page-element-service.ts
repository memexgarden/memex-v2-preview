export interface PageElementServiceInterface {
    notifyWhenCustomElementDefined(args: {
        tabId: number
        tagName: string
        eventName: string
    }): Promise<void>
}

export class PageElementService implements PageElementServiceInterface {
    constructor(
        private readonly scripting: Pick<
            typeof chrome.scripting,
            'executeScript'
        >,
    ) {}

    async notifyWhenCustomElementDefined({
        tabId,
        tagName,
        eventName,
    }: Parameters<
        PageElementServiceInterface['notifyWhenCustomElementDefined']
    >[0]): Promise<void> {
        await this.scripting.executeScript({
            target: { tabId },
            world: 'MAIN',
            args: [tagName, eventName],
            // Chrome's type definition omits the injected function's arguments.
            func: (elementTag?: string, readyEvent?: string) => {
                if (!elementTag || !readyEvent) {
                    throw new Error(
                        'Custom element notification requires a tag and event name',
                    )
                }
                void window.customElements.whenDefined(elementTag).then(() => {
                    window.requestAnimationFrame(() => {
                        document.dispatchEvent(new Event(readyEvent))
                    })
                })
            },
        })
    }
}

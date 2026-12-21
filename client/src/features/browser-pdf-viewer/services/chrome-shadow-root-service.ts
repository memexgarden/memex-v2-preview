import type { ShadowRootServiceInterface } from './types'

export class ChromeShadowRootService implements ShadowRootServiceInterface {
    constructor(private readonly dom: typeof chrome.dom) {}

    get openOrClosedShadowRoot() {
        return this.dom.openOrClosedShadowRoot?.bind(this.dom)
    }
}

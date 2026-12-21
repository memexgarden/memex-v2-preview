import type { DemoPageServiceInterface } from './types'

export class BrowserDemoPageService implements DemoPageServiceInterface {
    get url(): string {
        return window.location.href
    }

    get title(): string {
        return document.title
    }
}

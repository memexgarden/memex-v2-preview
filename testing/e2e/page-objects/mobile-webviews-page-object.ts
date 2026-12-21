import type { Browser, WebApp } from '@e2e-dev/web'
import type { Screen } from 'e2e'
import { ViewerPageObject } from './viewer-page-object.ts'

export class MobileWebViewsPageObject extends ViewerPageObject {
    constructor(
        app: WebApp,
        screen: Screen,
        private readonly browser: Browser,
    ) {
        super(app, screen, browser)
    }

    private get article() {
        return this.browser.frameLocator(
            'iframe[aria-label="Document content"]',
        )
    }
    private get sidebar() {
        return this.browser.frameLocator('iframe[aria-label="Memex sidebar"]')
    }
    get phoneTopBar() {
        return this.article.getByRole('navigation', { name: 'Page navigation' })
    }
    get phoneBottomBar() {
        return this.article.getByRole('navigation', { name: 'Page actions' })
    }
    get phoneRouteSheet() {
        return this.sidebar.getByRole('dialog', { name: 'Memex', exact: true })
    }
    get phoneMoreSheet() {
        return this.sidebar.getByRole('dialog', { name: 'More', exact: true })
    }
    get chat() {
        return this.sidebar.getByRole('textbox', { name: 'Chat message' }).or(
            this.sidebar.getByText('Connect your AI to continue', {
                exact: true,
            }),
        )
    }
    get publisher() {
        return this.article.getByText(
            'Internet Engineering Task Force (IETF)',
            { exact: true },
        )
    }

    get siteNavigation() {
        return this.article.getByRole('navigation', { name: 'Main navigation' })
    }
    get contentsLink() {
        return this.article.getByRole('link', {
            name: 'contents section',
            exact: true,
        })
    }
    get contentsTitle() {
        return this.article.getByRole('heading', {
            name: 'Contents',
            exact: true,
        })
    }

    async extraSurfaces() {
        return this.browser.evaluate(() => {
            const frame = Array.from(
                document.getElementsByTagName('iframe'),
            ).find((el) => el.getAttribute('aria-label') === 'Memex sidebar')
            const sheet = frame?.contentDocument?.querySelector(
                '[role="dialog"][aria-label="Memex"]',
            )
            if (!sheet) throw new Error('Missing sidebar sheet')
            const bounds = sheet.getBoundingClientRect()
            return Array.from(sheet.getElementsByTagName('*')).filter((el) => {
                const rect = el.getBoundingClientRect()
                if (
                    rect.width < bounds.width * 0.8 ||
                    rect.height < bounds.height * 0.7 ||
                    rect.bottom <= bounds.top ||
                    rect.top >= bounds.bottom ||
                    !el.checkVisibility({
                        opacityProperty: true,
                        visibilityProperty: true,
                    })
                )
                    return false
                const style = getComputedStyle(el)
                return (
                    style.backgroundColor !== 'rgba(0, 0, 0, 0)' ||
                    style.backgroundImage !== 'none' ||
                    style.borderWidth !== '0px'
                )
            }).length
        })
    }
}

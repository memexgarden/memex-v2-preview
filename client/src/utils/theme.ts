import { Logic } from '@app/common/features/core/logic/logic'

export type PageTheme = 'dark' | 'light' | 'unknown'

export function detectHostPageTheme(): PageTheme {
    const classTheme = detectPageThemeFromClasses()
    if (classTheme !== 'unknown') return classTheme

    const cssTheme = detectPageThemeFromCSS()
    if (cssTheme !== 'unknown') return cssTheme

    const bgTheme = detectPageThemeFromBackground()
    if (bgTheme !== 'unknown') return bgTheme

    return 'unknown'
}

function detectPageThemeFromClasses(): PageTheme {
    const body = document.body
    const html = document.documentElement

    const themeClasses = [
        'dark',
        'dark-mode',
        'dark-theme',
        'light',
        'light-mode',
        'light-theme',
        'theme-dark',
        'theme-light',
    ]

    for (const className of themeClasses) {
        if (
            body?.classList.contains(className) ||
            html?.classList.contains(className)
        ) {
            return className.includes('dark') ? 'dark' : 'light'
        }
    }

    return 'unknown'
}

function detectPageThemeFromCSS(): PageTheme {
    const root = document.documentElement
    if (!root) return 'unknown'
    const computedStyle = getComputedStyle(root)

    // Check for common theme variable patterns
    const bgColor =
        computedStyle.getPropertyValue('--background-color').trim() ||
        computedStyle.getPropertyValue('--bg-color').trim() ||
        computedStyle.backgroundColor

    if (bgColor && bgColor !== 'rgba(0, 0, 0, 0)') {
        return isColorDark(bgColor) ? 'dark' : 'light'
    }

    return 'unknown'
}

function detectPageThemeFromBackground(): PageTheme {
    const body = document.body
    const html = document.documentElement

    if (!body || !html) return 'unknown'

    const bodyBg = getComputedStyle(body).backgroundColor
    const htmlBg = getComputedStyle(html).backgroundColor

    // If body has a solid background, use that; otherwise check html
    const bgColor =
        bodyBg !== 'rgba(0, 0, 0, 0)' && bodyBg !== 'transparent'
            ? bodyBg
            : htmlBg

    if (
        bgColor &&
        bgColor !== 'rgba(0, 0, 0, 0)' &&
        bgColor !== 'transparent'
    ) {
        return isColorDark(bgColor) ? 'dark' : 'light'
    }

    return 'unknown'
}

function isColorDark(color: string): boolean {
    const rgbMatch = color.match(
        /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*[\d.]+)?\)/,
    )
    if (rgbMatch) {
        const [r, g, b] = rgbMatch.slice(1, 4).map(Number)
        const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
        return luminance < 0.5
    }

    if (color.startsWith('#')) {
        const hex = color.substring(1)
        if (hex.length === 3) {
            const r = parseInt(hex[0] + hex[0], 16)
            const g = parseInt(hex[1] + hex[1], 16)
            const b = parseInt(hex[2] + hex[2], 16)
            const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
            return luminance < 0.5
        } else if (hex.length === 6) {
            const r = parseInt(hex.substring(0, 2), 16)
            const g = parseInt(hex.substring(2, 4), 16)
            const b = parseInt(hex.substring(4, 6), 16)
            const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
            return luminance < 0.5
        }
    }

    // Default to light for unknown formats
    return false
}

interface HostPageThemeLogicState {
    theme: PageTheme
}

export class HostPageThemeLogic extends Logic<
    Record<string, never>,
    HostPageThemeLogicState
> {
    private observer: MutationObserver | null = null

    constructor(deps: Record<string, never>) {
        super({ deps, initialState: { theme: detectHostPageTheme() } })
    }

    protected async onInitialize(): Promise<void> {
        this.updateTheme()
        this.observer = new MutationObserver(this.updateTheme)

        if (document.documentElement) {
            this.observer.observe(document.documentElement, {
                attributes: true,
                attributeFilter: ['class', 'style'],
            })
        }
        if (document.body) {
            this.observer.observe(document.body, {
                attributes: true,
                attributeFilter: ['class', 'style'],
            })
        }
    }

    protected async onCleanup(): Promise<void> {
        this.observer?.disconnect()
        this.observer = null
    }

    private updateTheme = (): void => {
        const theme = detectHostPageTheme()
        if (this.state.theme !== theme) {
            this.setState({ theme })
        }
    }
}

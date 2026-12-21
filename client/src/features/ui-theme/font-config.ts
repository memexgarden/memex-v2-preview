export interface FontConfig {
    name: string
    importPath: string
    fontFamily: string
    weights: number[]
    subsets?: string[]
}

export const defaultFont: FontConfig = {
    name: 'Inter',
    importPath: 'local',
    fontFamily:
        '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    weights: [300, 400, 500, 600],
    subsets: ['latin'],
}

export let currentFont: FontConfig = defaultFont

export function setFont(font: FontConfig): void {
    currentFont = font
}

export function getFont(): FontConfig {
    return currentFont
}

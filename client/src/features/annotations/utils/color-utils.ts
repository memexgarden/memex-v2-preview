import { PageTheme } from './detect-light-dark'

// HSL color conversion utilities for neon effect
export function rgbToHsl(
    r: number,
    g: number,
    b: number,
): [number, number, number] {
    r /= 255
    g /= 255
    b /= 255

    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    let h = 0
    let s = 0
    const l = (max + min) / 2

    if (max !== min) {
        const d = max - min
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min)

        switch (max) {
            case r:
                h = (g - b) / d + (g < b ? 6 : 0)
                break
            case g:
                h = (b - r) / d + 2
                break
            case b:
                h = (r - g) / d + 4
                break
        }
        h /= 6
    }

    return [h * 360, s * 100, l * 100]
}

export function hslToRgb(
    h: number,
    s: number,
    l: number,
): [number, number, number] {
    h /= 360
    s /= 100
    l /= 100

    const hue2rgb = (p: number, q: number, t: number) => {
        if (t < 0) t += 1
        if (t > 1) t -= 1
        if (t < 1 / 6) return p + (q - p) * 6 * t
        if (t < 1 / 2) return q
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
        return p
    }

    let r, g, b

    if (s === 0) {
        r = g = b = l // achromatic
    } else {
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s
        const p = 2 * l - q
        r = hue2rgb(p, q, h + 1 / 3)
        g = hue2rgb(p, q, h)
        b = hue2rgb(p, q, h - 1 / 3)
    }

    return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)]
}

export function getContrastColor(
    colorValue: string,
    pageTheme: PageTheme,
): string {
    const rgb = parseRgb(colorValue)
    if (!rgb) {
        return getComputedStyle(document.documentElement)
            .getPropertyValue('--foreground')
            .trim()
    }

    const { r, g, b } = rgb
    const shouldDarken = pageTheme === 'light'

    if (shouldDarken) {
        // Darken by reducing each component by 30% for better contrast on light pages
        const darkerR = Math.max(0, Math.floor(r * 0.7))
        const darkerG = Math.max(0, Math.floor(g * 0.7))
        const darkerB = Math.max(0, Math.floor(b * 0.7))
        return `rgb(${darkerR}, ${darkerG}, ${darkerB})`
    } else {
        // Create a neon bright version for dark pages by significantly increasing brightness and saturation
        const [h, s, l] = rgbToHsl(r, g, b)
        // Clamp lightness to 80% through 100% and saturation to 90% through 100%.
        const brightL = Math.min(100, Math.max(80, l + 40))
        const brightS = Math.min(100, Math.max(90, s + 20))
        const [brightR, brightG, brightB] = hslToRgb(h, brightS, brightL)
        return `rgb(${brightR}, ${brightG}, ${brightB})`
    }
}

export function parseRgb(
    colorValue: string,
): { r: number; g: number; b: number } | null {
    if (colorValue.startsWith('#')) {
        const hex = colorValue.substring(1)
        if (hex.length === 3) {
            return {
                r: parseInt(hex[0] + hex[0], 16),
                g: parseInt(hex[1] + hex[1], 16),
                b: parseInt(hex[2] + hex[2], 16),
            }
        }
        return {
            r: parseInt(hex.substring(0, 2), 16),
            g: parseInt(hex.substring(2, 4), 16),
            b: parseInt(hex.substring(4, 6), 16),
        }
    }

    const rgbMatch = colorValue.match(
        /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*[\d.]+)?\)/,
    )
    if (rgbMatch) {
        return {
            r: parseInt(rgbMatch[1]),
            g: parseInt(rgbMatch[2]),
            b: parseInt(rgbMatch[3]),
        }
    }

    try {
        const tempEl = document.createElement('div')
        tempEl.style.color = colorValue
        tempEl.style.display = 'none'
        document.body.appendChild(tempEl)
        const computedColor = getComputedStyle(tempEl).color
        document.body.removeChild(tempEl)

        const compMatch = computedColor.match(
            /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*[\d.]+)?\)/,
        )
        if (compMatch) {
            return {
                r: parseInt(compMatch[1]),
                g: parseInt(compMatch[2]),
                b: parseInt(compMatch[3]),
            }
        }
    } catch (e) {
        console.error('Error parsing RGB color', e)
    }

    return null
}

export function getLuminance(r: number, g: number, b: number): number {
    const a = [r, g, b].map((v) => {
        v /= 255
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
    })
    return a[0] * 0.2126 + a[1] * 0.7152 + a[2] * 0.0722
}

export function getTextColorForBackground(
    colorValue: string,
): 'black' | 'white' {
    const rgb = parseRgb(colorValue)
    if (!rgb) return 'black'
    const luminance = getLuminance(rgb.r, rgb.g, rgb.b)
    return luminance > 0.179 ? 'black' : 'white'
}

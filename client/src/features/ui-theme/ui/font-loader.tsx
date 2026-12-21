import type { FC } from 'react'

interface LocalFontFaceDefinition {
    family: string
    fileName: string
    fontStyle: 'normal' | 'italic'
    fontWeight: number | string
    fontFormat: 'truetype' | 'woff2'
    fontStretch?: string
}

const LOCAL_FONT_FACES: LocalFontFaceDefinition[] = [
    {
        family: 'IBM Plex Serif',
        fileName: 'IBMPlexSerif-Regular.woff2',
        fontStyle: 'normal',
        fontWeight: 400,
        fontFormat: 'woff2',
    },
    {
        family: 'IBM Plex Serif',
        fileName: 'IBMPlexSerif-Italic.woff2',
        fontStyle: 'italic',
        fontWeight: 400,
        fontFormat: 'woff2',
    },
    {
        family: 'IBM Plex Serif',
        fileName: 'IBMPlexSerif-Medium.woff2',
        fontStyle: 'normal',
        fontWeight: 500,
        fontFormat: 'woff2',
    },
    {
        family: 'IBM Plex Serif',
        fileName: 'IBMPlexSerif-MediumItalic.woff2',
        fontStyle: 'italic',
        fontWeight: 500,
        fontFormat: 'woff2',
    },
    {
        family: 'IBM Plex Serif',
        fileName: 'IBMPlexSerif-SemiBold.woff2',
        fontStyle: 'normal',
        fontWeight: 600,
        fontFormat: 'woff2',
    },
    {
        family: 'IBM Plex Serif',
        fileName: 'IBMPlexSerif-SemiBoldItalic.woff2',
        fontStyle: 'italic',
        fontWeight: 600,
        fontFormat: 'woff2',
    },
    {
        family: 'IBM Plex Serif',
        fileName: 'IBMPlexSerif-Bold.woff2',
        fontStyle: 'normal',
        fontWeight: 700,
        fontFormat: 'woff2',
    },
    {
        family: 'IBM Plex Serif',
        fileName: 'IBMPlexSerif-BoldItalic.woff2',
        fontStyle: 'italic',
        fontWeight: 700,
        fontFormat: 'woff2',
    },
]

export function resolveExtensionResourceUrl(path: string): string | undefined {
    const chromeGlobal = (
        globalThis as {
            chrome?: {
                runtime?: {
                    id?: string
                    getURL?: (assetPath: string) => string
                }
            }
        }
    ).chrome

    if (!chromeGlobal?.runtime?.getURL) {
        return `/${path}`
    }

    if (!chromeGlobal.runtime.id) {
        return undefined
    }

    try {
        const url = chromeGlobal.runtime.getURL(path)
        if (!url || url.startsWith('chrome-extension://invalid')) {
            return undefined
        }

        return url
    } catch {
        return undefined
    }
}

function getAliasedFontFaces(): LocalFontFaceDefinition[] {
    return LOCAL_FONT_FACES.flatMap((fontFace) =>
        fontFace.family === 'IBM Plex Serif'
            ? [
                  fontFace,
                  {
                      ...fontFace,
                      family: 'DM Serif Display',
                  },
              ]
            : [fontFace],
    )
}

function buildFontFaceCss(): string {
    return getAliasedFontFaces()
        .flatMap(
            ({
                family,
                fileName,
                fontStyle,
                fontWeight,
                fontStretch,
                fontFormat,
            }) => {
                const fontUrl = resolveExtensionResourceUrl(
                    `public/files/fonts/${fileName}`,
                )
                if (!fontUrl) {
                    return []
                }

                return [
                    `@font-face {
    font-family: '${family}';
    src: url('${fontUrl}') format('${fontFormat}');
    font-style: ${fontStyle};
    font-weight: ${fontWeight};
    ${fontStretch != null ? `font-stretch: ${fontStretch};` : ''}
    font-display: swap;
}`,
                ]
            },
        )
        .join('\n')
}

const LOCAL_FONT_FACES_CSS = buildFontFaceCss()

export function getLocalFontFacesCss(): string {
    return LOCAL_FONT_FACES_CSS
}

// The website and injected readers both install a mock chrome.runtime.id.
// Only the website entry loads the static font stylesheet.
let staticWebFontRuntime: typeof chrome.runtime | undefined

export function registerStaticWebFontRuntime(
    runtime: typeof chrome.runtime,
): void {
    staticWebFontRuntime = runtime
}

export const FontLoader: FC = () => {
    const embedded = String(import.meta.env.VITE_IS_OBSIDIAN) === 'true'
    if (
        !LOCAL_FONT_FACES_CSS ||
        (!embedded &&
            (!globalThis.chrome?.runtime?.id ||
                globalThis.chrome.runtime === staticWebFontRuntime))
    ) {
        return null
    }

    return (
        <style
            data-memex-local-font-faces="true"
            dangerouslySetInnerHTML={{ __html: LOCAL_FONT_FACES_CSS }}
        />
    )
}

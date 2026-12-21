import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { readWebsiteEntryAssets } from './app-shell-manifest.mjs'

const repoRoot = resolve(import.meta.dirname, '../..')
const TEMPLATE_PATH = resolve(
    repoRoot,
    'client/touchpoints/self-hosting/web/index.template.html',
)

// The shared template paints the page in the theme colour. The mobile
// sidebar is laid over the native browser, so its page stays transparent.
export const TRANSPARENT_PAGE_STYLE = `<style>
            html,
            body,
            html[data-memex-theme='light'],
            html[data-memex-theme='light'] body {
                background: transparent;
            }
        </style>`

/**
 * Writes the page of the mobile app's saved screen, `/mobile-saved-page/`,
 * from the `mobile-saved-page` build's Vite manifest. The app shows this page
 * after a share, so every web deployment serves it.
 */
export async function writeMobileSavedPageShell(outDir) {
    await writeMobilePageShell(outDir, 'mobile-saved-page', [])
}

/**
 * Writes the page of the mobile app's sidebar, `/mobile-sidebar/`, from the
 * `mobile-sidebar` build's Vite manifest. Every web deployment serves it.
 */
export async function writeMobileSidebarShell(outDir) {
    await writeMobilePageShell(outDir, 'mobile-sidebar', [
        TRANSPARENT_PAGE_STYLE,
    ])
}

async function writeMobilePageShell(outDir, target, extraTags) {
    const [{ entryUrl, modulePreloads, styles }, template] = await Promise.all([
        readWebsiteEntryAssets(outDir, target),
        readFile(TEMPLATE_PATH, 'utf8'),
    ])
    const tags = [
        ...extraTags,
        ...modulePreloads.map(
            (url) => `<link rel="modulepreload" crossorigin href="${url}" />`,
        ),
        ...styles.map(
            (url) => `<link rel="stylesheet" crossorigin href="${url}" />`,
        ),
    ]
    const html = template
        .replace('{{STYLES}}', tags.join('\n        '))
        .replace('{{ENTRY}}', entryUrl)
    if (html.includes('{{')) {
        throw new Error(
            `The ${target} page template contains unresolved placeholders`,
        )
    }
    await mkdir(resolve(outDir, target), { recursive: true })
    await writeFile(resolve(outDir, `${target}/index.html`), html)
}

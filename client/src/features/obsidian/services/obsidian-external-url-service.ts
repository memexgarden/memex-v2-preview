import type { ObsidianExternalUrlServiceInterface } from './types'

interface ElectronShellModule {
    shell?: {
        openExternal?: (url: string) => Promise<void> | void
    }
}

type RequireFunction = (moduleName: string) => unknown

function getElectronRequire(): RequireFunction | null {
    const maybeRequire = (
        globalThis as typeof globalThis & { require?: unknown }
    ).require

    return typeof maybeRequire === 'function'
        ? (maybeRequire as RequireFunction)
        : null
}

export function isSupportedExternalUrl(url: string): boolean {
    try {
        const parsedUrl = new URL(url)
        return parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:'
    } catch {
        return false
    }
}

export class ObsidianExternalUrlService implements ObsidianExternalUrlServiceInterface {
    openWithAnchor(url: string): boolean {
        if (!isSupportedExternalUrl(url)) {
            return false
        }

        const anchor = document.createElement('a')
        anchor.href = url
        anchor.target = '_blank'
        anchor.rel = 'noopener noreferrer'
        anchor.style.display = 'none'

        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()

        return true
    }

    async openInHost(url: string): Promise<boolean> {
        if (!isSupportedExternalUrl(url)) {
            return false
        }

        const electronRequire = getElectronRequire()
        if (electronRequire != null) {
            let electron: ElectronShellModule | undefined
            try {
                electron = electronRequire('electron') as ElectronShellModule
            } catch {
                // Fall back to the browser open path when Electron APIs are absent.
            }
            if (electron?.shell?.openExternal != null) {
                await electron.shell.openExternal(url)
                return true
            }
        }

        return this.openWithAnchor(url)
    }
}

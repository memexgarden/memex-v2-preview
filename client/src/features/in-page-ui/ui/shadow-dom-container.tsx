import type { App } from '@/features/core/types'
import { FrontendAppProvider } from '@/features/core/ui/frontend-app-context'
import type { ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { OverlayEnvironmentProvider } from '@/features/core/ui/components/overlay'

// The parts of a shadow DOM mount that do not bundle the UI stylesheet, for a
// runtime that renders into a shadow root another runtime styled (the mobile
// sidebar's drawer stage). `shadow-dom-mount.tsx` creates styled mounts.

export interface Mount {
    /** The host element in the real DOM */
    host: HTMLElement
    /** The shadow root of the host element */
    shadow: ShadowRoot
    /** The container element in the shadow DOM (where React DOM will be mounted) */
    container: HTMLElement
}

/**
 * Adds a container to the shadow root of an existing mount. The shadow root
 * keeps its styles; removing the container leaves the host in place.
 */
export const createContainerInShadowRoot = (params: {
    mount: Pick<Mount, 'host' | 'shadow'>
    containerElementId: string
    containerElementCss?: string
}): Mount => {
    params.mount.shadow.getElementById(params.containerElementId)?.remove()
    const container = document.createElement('div')
    container.id = params.containerElementId
    container.style.opacity = '1'
    if (params.containerElementCss) {
        container.style.cssText = params.containerElementCss
    }
    params.mount.shadow.appendChild(container)
    return { host: params.mount.host, shadow: params.mount.shadow, container }
}

export function mountComponent(
    mount: Mount,
    wrapper: ReactElement,
    app: App,
): Root {
    const root = createRoot(mount.container)
    root.render(
        <OverlayEnvironmentProvider anchor={mount.container}>
            <FrontendAppProvider app={app}>{wrapper}</FrontendAppProvider>
        </OverlayEnvironmentProvider>,
    )
    return root
}

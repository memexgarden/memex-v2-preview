import { createMount } from '@/features/in-page-ui/shadow-dom-mount'
import { Sidebar } from '@/features/in-page-ui/ui/sidebar'
import {
    DEFAULT_CONTAINER_ELEMENT_ID,
    DEFAULT_HOST_ELEMENT_ID,
    mountSidebarRuntimeInto,
    removeSidebarRuntimeDom,
    type MountedSidebarRuntime,
    type MountSidebarRuntimeParams,
} from './ui/mount'

export {
    mountSidebarRuntimeInto,
    removeSidebarRuntimeDom,
    type MountedSidebarRuntime,
    type MountSidebarRuntimeParams,
} from './ui/mount'

/**
 * Mounts the sidebar runtime into a new styled shadow DOM host, with the
 * sidebar loaded with it unless the caller passes another.
 */
export async function mountSidebarRuntime(
    params: Omit<MountSidebarRuntimeParams, 'SidebarComponent'> &
        Partial<Pick<MountSidebarRuntimeParams, 'SidebarComponent'>>,
): Promise<MountedSidebarRuntime> {
    const hostElementId = params.hostElementId ?? DEFAULT_HOST_ELEMENT_ID
    const globalStyleElementId = params.globalStyleElementId

    removeSidebarRuntimeDom({ hostElementId, globalStyleElementId })

    const mount = createMount({
        hostElementId,
        containerElementId:
            params.containerElementId ?? DEFAULT_CONTAINER_ELEMENT_ID,
        hostElementCss: params.hostElementCss,
        containerElementCss: params.containerElementCss,
    })

    return mountSidebarRuntimeInto({
        ...params,
        SidebarComponent: params.SidebarComponent ?? Sidebar,
        mount,
        removeMount: () => mount.host.remove(),
    })
}

export type {
    MobileBrowserNavigationControls,
    SidebarRuntimeRenderMode,
} from './types'

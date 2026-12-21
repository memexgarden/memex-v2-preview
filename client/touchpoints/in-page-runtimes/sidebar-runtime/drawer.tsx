// Stage 2 of the mobile page helper: the page tools. The core stage
// (`core.tsx`) imports it lazily, so its chunks hold only what the core does
// not. It runs the global UI logic in page helper mode (no session, state
// pushed from the sidebar view), the saved highlights, the selection tooltip,
// the save notification, the YouTube tools and the site buttons. The sidebar
// itself is the sidebar view; this stage neither bundles nor renders it.
import { MOBILE_SIDEBAR_INLINE_ICONS } from 'virtual:memex-mobile-sidebar-inline-icons'
import { createContainerInShadowRoot } from '@/features/in-page-ui/ui/shadow-dom-container'
import { mountPageHelperTools } from '../page-helper/mount-page-tools'
import { getMemexBaseUrl } from '@/utils/memex-url-utils'
import {
    getErrorMessage,
    mobileMountCss,
    postErrorReport,
    SIDEBAR_RUNTIME_TAB_ID,
    type MobileRuntimeGlobal,
} from './runtime-globals'

// The id the page's own UI code looks for (`overlay/environment.ts`).
const PAGE_TOOLS_HOST_ELEMENT_ID = 'memex-in-page-ui-host'
const PAGE_TOOLS_CONTAINER_ELEMENT_ID = 'memex-in-page-ui-container'

export async function bootPageHelperTools(): Promise<void> {
    const global = globalThis as MobileRuntimeGlobal
    const stage1 = global.__memexSidebarRuntimeStage1
    if (!stage1) {
        // Not fatal for the page: the core stage asked for the page tools
        // and was removed while their chunks loaded.
        postErrorReport({
            type: 'message',
            message: 'The page tools stage needs the core stage on the page',
            context: 'mobile-page-helper:missing-core-stage',
            user: null,
        })
        return
    }
    try {
        const previousHostId = stage1.shadowMount.host.id
        await mountPageHelperTools({
            transport: stage1.transport,
            errorHandling: stage1.errorHandling,
            pageHelperHost: stage1.pageHelperHost,
            sidebar: stage1.sidebar,
            renderMode: 'mobile-browser',
            baseUrl: getMemexBaseUrl(),
            tabId: SIDEBAR_RUNTIME_TAB_ID,
            inlineIcons: MOBILE_SIDEBAR_INLINE_ICONS,
            isCurrent: () => global.__memexSidebarRuntimeStage1 === stage1,
            unmountContentScript: () => {
                void global.__memex_cleanup?.()
            },
            createMount: () => {
                stage1.shadowMount.host.id = PAGE_TOOLS_HOST_ELEMENT_ID
                return createContainerInShadowRoot({
                    mount: stage1.shadowMount,
                    containerElementId: PAGE_TOOLS_CONTAINER_ELEMENT_ID,
                    containerElementCss: mobileMountCss,
                })
            },
            removeMount: (mount) => {
                mount.container.remove()
                stage1.shadowMount.host.id = previousHostId
                stage1.pageTools = null
            },
            onMount: (tools) => {
                stage1.pageTools = tools
            },
        })
        if (stage1.pageTools) stage1.pageToolsStatus = 'mounted'
    } catch (error) {
        stage1.pageToolsStatus = 'idle'
        stage1.errorHandling.captureError(error, {
            context: `mobile-page-helper:page-tools-boot: ${getErrorMessage(error)}`,
            errorClass: 'red',
        })
    }
}

import { Suspense } from 'react'
import { getContextSidebarSurface } from '@/features/context-sidebar/ui'
import { lazySurface } from '@/features/global-ui-state/ui/full-screen-overlay/lazy-surface'
import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import type { SearchFilterSidebarProps } from '../search-filter-sidebar'

let filterSidebarModulePromise: Promise<
    typeof import('../search-filter-sidebar')
> | null = null

export function preloadFilterSidebarModule(): Promise<
    typeof import('../search-filter-sidebar')
> {
    if (filterSidebarModulePromise == null) {
        filterSidebarModulePromise = import('../search-filter-sidebar').catch(
            (error) => {
                filterSidebarModulePromise = null
                throw error
            },
        )
    }
    return filterSidebarModulePromise
}

export { scheduleAfterIdle } from '@/utils/schedule-after-idle'

const SearchFilterSidebar = lazySurface(
    async () => (await preloadFilterSidebarModule()).SearchFilterSidebar,
)
const SearchFilterSidebarContent = lazySurface(
    async () => (await preloadFilterSidebarModule()).default,
)

export function FilterSidebarSlot({
    sidebar,
    layout,
    shouldMountClosed = false,
}: {
    sidebar: SearchFilterSidebarProps
    layout: 'controlled' | 'standalone' | 'mobile'
    /**
     * Mounts the lazy sidebar content while closed once the rest of the surface
     * is ready, so opening the sidebar does not wait for the chunk or initial
     * mount. Mobile bottom sheets still mount only while open.
     */
    shouldMountClosed?: boolean
}) {
    const shouldMount =
        sidebar.isOpen || (layout !== 'mobile' && shouldMountClosed)
    if (!shouldMount) return null

    return (
        <Suspense fallback={null}>
            {layout === 'mobile' ? (
                <SearchFilterSidebarContent
                    {...sidebar}
                    hasHeader={false}
                    noTopPadding
                    surface="popover"
                />
            ) : layout === 'controlled' ? (
                <ScrollArea
                    scrollFade
                    className="flex flex-col relative z-30 min-w-0"
                >
                    <SearchFilterSidebarContent
                        {...sidebar}
                        hasHeader={false}
                        surface={getContextSidebarSurface(sidebar)}
                    />
                </ScrollArea>
            ) : (
                <SearchFilterSidebar {...sidebar} />
            )}
        </Suspense>
    )
}

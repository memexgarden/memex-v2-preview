import { ContextSidebarShell } from '@/features/context-sidebar/ui'
import { UnifiedAskSearchSurfaceFrame } from '@/features/shared-composer/ui/unified-ask-search-surface-frame'
import { ReferenceSearchOverlaySurface } from '@/features/search/ui/reference-search-overlay'
import type { ReferenceSearchOverlaySurfaceProps } from '@/features/search/ui/reference-search-overlay/types'

export const AppReferenceSearchOverlaySurface = (
    props: ReferenceSearchOverlaySurfaceProps,
) => (
    <ReferenceSearchOverlaySurface
        {...props}
        ContextSidebarShell={ContextSidebarShell}
        UnifiedAskSearchSurfaceFrame={UnifiedAskSearchSurfaceFrame}
    />
)

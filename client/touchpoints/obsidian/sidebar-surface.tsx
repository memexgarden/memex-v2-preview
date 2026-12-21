import { useLogic } from '@/features/core/logic/use-logic'
import type { ObsidianRuntime } from './runtime'
import type { MemexSidebarHostMessage } from '@/features/obsidian/sidebar-iframe-bridge'
import { ObsidianSidebarSurfaceLogic } from '@/features/obsidian/ui/obsidian-sidebar-surface-logic'

export interface ObsidianSidebarSurfaceProps {
    runtime: ObsidianRuntime
    startLoginFlow: () => Promise<void>
    openExternalUrl: (url: string) => Promise<void>
    onHostBridgeReady?: (
        sendMessage: (message: MemexSidebarHostMessage) => void,
    ) => void
    onHostBridgeClosed?: () => void
}

export const ObsidianSidebarSurface = ({
    runtime,
    startLoginFlow,
    openExternalUrl,
    onHostBridgeReady,
    onHostBridgeClosed,
}: ObsidianSidebarSurfaceProps) => {
    const { logic } = useLogic({
        LogicClass: ObsidianSidebarSurfaceLogic,
        deps: { runtime },
        inputs: {
            startLoginFlow,
            openExternalUrl,
            onHostBridgeReady,
            onHostBridgeClosed,
        },
    })
    const { handleIframeRef, embedUrl, handleIframeLoad } = logic

    return (
        // Reviewed: RX-09
        <div
            className="bg-background"
            style={{
                position: 'relative',
                display: 'flex',
                flex: 1,
                width: '100%',
                height: '100%',
                minHeight: 0,
                overflow: 'hidden',
            }}
        >
            {/* oxlint-disable-next-line react/iframe-missing-sandbox -- Obsidian sidebar embeds the Memex web app, which requires scripts, same-origin storage, auth cookies, and forms */}
            <iframe
                ref={handleIframeRef}
                src={embedUrl}
                title="Memex Sidebar"
                allow="clipboard-write"
                onLoad={handleIframeLoad}
                style={{
                    flex: 1,
                    width: '100%',
                    height: '100%',
                }}
            />
        </div>
    )
}

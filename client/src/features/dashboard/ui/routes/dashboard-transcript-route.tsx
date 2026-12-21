import { Suspense } from 'react'
import type { ReaderSidebarContent } from '@/features/reader-sidebar/types'
import type { DashboardInnerProps } from '../../types'
import { FrozenDashboardSurface } from '../frozen-dashboard-surface'
import {
    DashboardSurfacePane,
    type DashboardSurfacePlacement,
} from './dashboard-surface-pane'

export function DashboardTranscriptRouteSurface(props: {
    dashboardProps: DashboardInnerProps
    placement: DashboardSurfacePlacement
    sideColumnWidth: number
    transcriptContent: ReaderSidebarContent | undefined
}) {
    const { ReaderSidebar } = props.dashboardProps.uiCapabilities.dashboard
    const isVisible = props.placement !== 'hidden'
    return (
        <DashboardSurfacePane
            testId="dashboard-transcript-route"
            placement={props.placement}
            isFocused={isVisible}
            sideColumnWidth={props.sideColumnWidth}
        >
            <FrozenDashboardSurface isActive={isVisible}>
                <div
                    className={
                        'flex-auto w-full h-full min-w-0 min-h-0 flex overflow-hidden *:flex-auto *:w-full *:min-w-0 *:min-h-0'
                    }
                >
                    <Suspense fallback={null}>
                        <ReaderSidebar
                            {...props.dashboardProps}
                            readerContent={props.transcriptContent}
                        />
                    </Suspense>
                </div>
            </FrozenDashboardSurface>
        </DashboardSurfacePane>
    )
}

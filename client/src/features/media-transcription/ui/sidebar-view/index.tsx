import { CardTitle } from '@/features/core/ui/coss/card'
import { useSyncExternalStore, type FC } from 'react'
import {
    subscribeToBrowserDeviceInfo,
    getBrowserDeviceInfoSnapshot,
    getDefaultBrowserDeviceInfo,
} from '@/features/ui-environment/device-info'
import { EmptyDescription } from '@/features/core/ui/coss/empty'
import { Empty } from '@/features/core/ui/coss/empty'
import { Button } from '@/features/core/ui/coss/button'
import { AlertDescription } from '@/features/core/ui/coss/alert'
import { Alert } from '@/features/core/ui/coss/alert'

import { TranscriptDisplay } from '@/features/transcript-display/ui'
import { type TranscriptSegment } from '@app/common/features/transcript-display/types'
import { useLogic } from '@/features/core/logic/use-logic'
import type { CSContextType } from '@/content-script/types'
import { VideoTranscriptSidebarLogic } from './logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { RotateCwIcon } from '@/features/icons'

export interface VideoTranscriptSidebarProps extends CSContextType {
    videoElement?: HTMLVideoElement
}

export const VideoTranscriptSidebar: FC<VideoTranscriptSidebarProps> = (
    props,
) => {
    const tooltipDeviceInfo = useSyncExternalStore(
        subscribeToBrowserDeviceInfo,
        getBrowserDeviceInfoSnapshot,
        getDefaultBrowserDeviceInfo,
    )

    const { logic, state } = useLogic({
        LogicClass: VideoTranscriptSidebarLogic,
        deps: {
            services: props.services,
            globalLogic: props.globalLogic,
            bgModules: props.bgModules,
            storage: props.storage,
        },
        inputs: props,
    })

    return (
        <div className="flex flex-col h-full bg-background">
            <div className="flex items-center justify-between p-4 border-b">
                <CardTitle render={<h2 />}>Video Transcript</CardTitle>
                <LazyTooltip
                    render={<span />}
                    disabled={!tooltipDeviceInfo.shouldUseHoverInteractions}
                    disableHoverablePopup
                    delay={0}
                    placement={'top'}
                    offset={4}
                    content={'Reload transcript'}
                >
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Reload transcript"
                        onClick={logic.loadTranscript}
                        disabled={state.loadState === 'running'}
                    >
                        <RotateCwIcon size="16px" className="shrink-0" />
                    </Button>
                </LazyTooltip>
            </div>

            <div className="flex-1 overflow-hidden flex flex-col">
                {state.loadState === 'running' && (
                    <TranscriptDisplay
                        transcript={null}
                        showTranscript="running"
                        searchTerm={state.searchTerm}
                        currentTime={state.videoTime}
                        onSearchTermChange={logic.setSearchTerm}
                        onSegmentClick={logic.handleSegmentClick}
                    />
                )}

                {state.loadError && (
                    <Alert variant="error">
                        <AlertDescription>{state.loadError}</AlertDescription>
                        <Button
                            variant="default"
                            size="sm"
                            onClick={logic.loadTranscript}
                        >
                            {'Retry'}
                        </Button>
                    </Alert>
                )}

                {state.loadState !== 'running' &&
                    !state.loadError &&
                    state.transcript && (
                        <TranscriptDisplay
                            transcript={state.transcript}
                            showTranscript="success"
                            searchTerm={state.searchTerm}
                            currentTime={state.videoTime}
                            onSearchTermChange={logic.setSearchTerm}
                            onSegmentClick={logic.handleSegmentClick}
                        />
                    )}

                {state.loadState !== 'running' &&
                    !state.loadError &&
                    !state.transcript && (
                        <Empty>
                            <EmptyDescription>
                                No transcript available
                            </EmptyDescription>
                            <Button
                                variant="default"
                                size="sm"
                                onClick={logic.loadTranscript}
                            >
                                {'Load Transcript'}
                            </Button>
                        </Empty>
                    )}
            </div>
        </div>
    )
}

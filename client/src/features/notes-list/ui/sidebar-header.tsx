import type { ReactNode } from 'react'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { Badge } from '@/features/core/ui/coss/badge'
import { Button } from '@/features/core/ui/coss/button'
import { ChevronLeftIcon } from '@/features/icons'

export function NotesSidebarHeader(props: {
    title: string
    noteCount: number
    canNavigateBack: boolean | undefined
    onNavigateBack: (() => void) | undefined
    exportControl: ReactNode
    setHeaderRowRef: (element: HTMLDivElement | null) => void
}) {
    const { setHeaderRowRef } = props
    return (
        <div
            data-feature-part="HeaderRow"
            className="flex items-center justify-between gap-2 p-2"
            ref={setHeaderRowRef}
        >
            <div
                data-feature-part="HeaderLeading"
                className="flex items-center min-w-0 gap-2"
            >
                {props.canNavigateBack ? (
                    <>
                        <LazyTooltip
                            render={
                                <Button
                                    variant="outline"
                                    size="icon-sm"
                                    aria-label="Back"
                                    onClick={props.onNavigateBack}
                                >
                                    <ChevronLeftIcon
                                        size="16px"
                                        className="shrink-0"
                                    />
                                </Button>
                            }
                            side="top"
                            align="center"
                            sideOffset={4}
                            content={'Back'}
                        />
                        <h3
                            data-feature-part="SidebarHeaderTitle"
                            className="min-w-0 m-0 overflow-hidden text-ellipsis"
                        >
                            {props.title}
                        </h3>
                    </>
                ) : (
                    <>
                        <h3
                            data-feature-part="SidebarHeaderTitle"
                            className="min-w-0 m-0 overflow-hidden text-ellipsis text-base font-bold"
                        >
                            Notes
                        </h3>
                        <Badge
                            data-feature-part="NotesCountPill"
                            data-testid="notes-sidebar-count"
                            aria-label={`${props.noteCount} notes on this page`}
                        >
                            {props.noteCount}
                        </Badge>
                    </>
                )}
            </div>
            <div
                data-feature-part="HeaderActions"
                className="flex items-center justify-end gap-2"
            >
                {props.exportControl}
            </div>
        </div>
    )
}

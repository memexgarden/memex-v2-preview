import { type DashboardImportProgressModel } from '../import-progress-model'
import type { MouseEventHandler, ReactNode } from 'react'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    isDashboardImportProgressFinished,
    isDashboardImportProgressStatusTerminal,
} from '../import-progress-model'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { MOBILE_GLASS_TOP_ICON_CLASS } from '@/features/core/ui/mobile-glass'
import { GlassButton } from '@/features/core/ui/project-registry/overlay-button/glass'
import { CheckIcon, PlusIcon, XIcon } from '@/features/icons'

export { isDashboardImportProgressFinished } from '../import-progress-model'
/** Told to assistive tech while the Add button's next press only hides a finished import's summary. */
export const ADD_CONTENT_FINISHED_IMPORT_DESCRIPTION =
    'Imports finished. Press to hide the import summary, then press again to add content.'
export function DashboardImportProgressButton(props: {
    progress: DashboardImportProgressModel | null | undefined
    isImportActive?: boolean
    label?: ReactNode
    ariaLabel: string
    /**
     * Accessible description while a finished import shows, for a button
     * whose press then only hides that import's summary.
     */
    finishedAriaDescription?: string
    actionId?: string
    tooltip?: string
    tooltipPlacement?: 'top' | 'bottom' | 'left' | 'right'
    onClick?: MouseEventHandler<HTMLButtonElement>
    showPrimaryChrome?: boolean
    fullWidth?: boolean
    /** The round glass button of the mobile top bar. */
    isGlass?: boolean
}) {
    const isFinished = isDashboardImportProgressFinished(props.progress)
    const isFinishedWithFailures =
        isFinished &&
        (props.progress?.jobs.some((job) => job.failedCount > 0) ?? false)
    const hasActiveJob =
        props.progress?.jobs.some(
            (job) => !isDashboardImportProgressStatusTerminal(job.status),
        ) ?? false
    const isRunning = props.isImportActive === true || hasActiveJob
    const hasVisibleProgress = isRunning || isFinished
    const icon = isFinishedWithFailures ? (
        <XIcon
            className={cn(
                'shrink-0',
                props.isGlass === true
                    ? MOBILE_GLASS_TOP_ICON_CLASS
                    : undefined,
            )}
        />
    ) : isFinished ? (
        <CheckIcon
            className={cn(
                'shrink-0',
                props.isGlass === true
                    ? MOBILE_GLASS_TOP_ICON_CLASS
                    : undefined,
            )}
        />
    ) : (
        <PlusIcon
            className={cn(
                'shrink-0',
                props.isGlass === true
                    ? MOBILE_GLASS_TOP_ICON_CLASS
                    : undefined,
            )}
        />
    )
    return (
        <div
            data-dashboard-add-content-import-running={
                isRunning ? 'true' : undefined
            }
            data-dashboard-add-content-import-finished={
                isFinished ? 'true' : undefined
            }
            className={cn(
                'h-8 min-w-8 min-h-8 flex items-center justify-center',
                (props.fullWidth ?? false)
                    ? 'w-full'
                    : props.label
                      ? 'w-auto'
                      : 'w-8',
                props.isGlass === true && 'size-11',
            )}
        >
            <LazyTooltip
                render={
                    props.isGlass === true ? (
                        <GlassButton
                            data-action-id={props.actionId}
                            onClick={props.onClick}
                            variant={
                                isFinishedWithFailures
                                    ? 'destructive'
                                    : 'outline'
                            }
                            size="top-bar"
                            aria-label={props.ariaLabel}
                            aria-description={
                                isFinished
                                    ? props.finishedAriaDescription
                                    : undefined
                            }
                        >
                            {icon}
                            {props.label}
                        </GlassButton>
                    ) : (
                        <Button
                            data-action-id={props.actionId}
                            onClick={props.onClick}
                            variant={
                                props.showPrimaryChrome === false
                                    ? 'ghost'
                                    : isFinishedWithFailures
                                      ? 'destructive'
                                      : 'default'
                            }
                            size={props.label ? 'sm' : 'icon-sm'}
                            aria-label={props.ariaLabel}
                            aria-description={
                                isFinished
                                    ? props.finishedAriaDescription
                                    : undefined
                            }
                        >
                            {icon}
                            {props.label}
                        </Button>
                    )
                }
                side={props.tooltipPlacement}
                align="center"
                sideOffset={4}
                content={hasVisibleProgress ? undefined : props.tooltip}
            />
        </div>
    )
}

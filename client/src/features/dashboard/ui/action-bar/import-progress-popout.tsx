import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { useOverlay } from '@/features/core/ui/components/overlay'
import {
    getDashboardImportJobStatusLabel,
    isDashboardImportProgressFinished,
    type DashboardImportProgressModel,
} from '../../import-progress-model'
import {
    Accordion,
    AccordionItem,
    AccordionPanel,
    AccordionTrigger,
} from '@/features/core/ui/coss/accordion'
import { Badge } from '@/features/core/ui/coss/badge'
import { Progress } from '@/features/core/ui/coss/progress'
import { Button } from '@/features/core/ui/coss/button'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    ProgressIndicator,
    ProgressTrack,
} from '@/features/core/ui/coss/progress'
import { useLogic } from '@/features/core/logic/use-logic'
import { DashboardImportProgressPopoutLogic } from './dashboard-import-progress-popout-logic'

export function DashboardImportProgressPopout(props: {
    progress: DashboardImportProgressModel
    onToggleFailures: (jobId: string) => void
    onHide: () => void
}) {
    const { logic, state } = useLogic({
        LogicClass: DashboardImportProgressPopoutLogic,
        deps: {},
    })
    const { targetElement, isOpen, placement } = state
    const jobs = props.progress.jobs
    const totalCount = jobs.reduce((total, job) => total + job.totalCount, 0)
    const successfulCount = jobs.reduce(
        (total, job) => total + job.successfulCount,
        0,
    )
    const failedCount = jobs.reduce((total, job) => total + job.failedCount, 0)
    const processedCount = jobs.reduce(
        (total, job) => total + job.processedCount,
        0,
    )
    const isFinished = isDashboardImportProgressFinished(props.progress)
    const progressPercent =
        totalCount === 0 ? 0 : Math.round((processedCount / totalCount) * 100)
    const importProgressOverlay = useOverlay({
        kind: 'popover',
        isOpen,
        targetRef: targetElement,
        placement,
        offset: 8,
        closeOnClickOutside: false,
        restoreFocus: false,
        overlayId: 'save-content-bulk-import-progress',
    })
    if (!targetElement || !isOpen) {
        return null
    }
    return (
        <Popover {...importProgressOverlay.rootProps} modal={false}>
            <PopoverPopup
                anchor={targetElement}
                {...importProgressOverlay.positionProps}
                portalProps={importProgressOverlay.portalProps}
                {...importProgressOverlay.popupProps}
                {...importProgressOverlay.focusProps}
                className="w-67.5 overflow-hidden"
                onMouseEnter={logic.clearCloseTimer}
                onMouseLeave={logic.scheduleClose}
            >
                <div className={'flex w-full flex-col gap-3'}>
                    <div
                        className={cn(
                            'min-w-0',
                            isFinished
                                ? 'flex items-center justify-between gap-3'
                                : 'block',
                        )}
                    >
                        <div className={'flex flex-1 flex-col gap-1 min-w-0'}>
                            <div>
                                {isFinished
                                    ? 'Imports finished'
                                    : jobs.length === 1
                                      ? 'Importing content'
                                      : `${jobs.length} imports running`}
                            </div>
                            <div className="text-muted-foreground">
                                {successfulCount} saved · {failedCount} failed
                            </div>
                        </div>
                        {isFinished ? (
                            <Button
                                onClick={props.onHide}
                                variant={'outline'}
                                size="xs"
                            >
                                {'Hide'}
                            </Button>
                        ) : null}
                    </div>

                    {!isFinished && (
                        <Progress
                            value={progressPercent}
                            aria-label={'Overall import progress'}
                        >
                            <div className="flex flex-col items-center gap-3">
                                <ProgressTrack className="flex-1">
                                    <ProgressIndicator />
                                </ProgressTrack>
                                <div
                                    className={
                                        'inline-flex shrink-0 items-baseline min-w-14.5 justify-end'
                                    }
                                >
                                    <span>{processedCount}</span>
                                    <span className="text-muted-foreground">
                                        {' '}
                                        / {totalCount}
                                    </span>
                                </div>
                            </div>
                        </Progress>
                    )}

                    <div className={'flex max-h-96 flex-col'}>
                        <ScrollArea className={'flex flex-col'}>
                            <div className={'flex flex-col gap-2.5 pr-0.5'}>
                                {jobs.map((job) => {
                                    const hasFailureItems =
                                        (job.failedItems?.length ?? 0) > 0
                                    const shouldUseDescriptionAsTitle =
                                        job.status === 'failed' &&
                                        job.description != null
                                    const jobTitle = shouldUseDescriptionAsTitle
                                        ? job.description
                                        : job.title
                                    const shouldShowJobProgress = !(
                                        job.status === 'failed' &&
                                        hasFailureItems
                                    )
                                    return (
                                        <div
                                            key={job.id}
                                            className={
                                                'flex-col items-stretch gap-2 min-w-0'
                                            }
                                        >
                                            <div
                                                className={
                                                    'flex items-center justify-between gap-2 min-w-0'
                                                }
                                            >
                                                <div
                                                    className={
                                                        'min-w-0 flex-1 truncate'
                                                    }
                                                >
                                                    {jobTitle}
                                                </div>
                                                <Badge
                                                    size="sm"
                                                    className="shrink-0"
                                                >
                                                    {getDashboardImportJobStatusLabel(
                                                        job.status,
                                                    )}
                                                </Badge>
                                            </div>
                                            {job.description &&
                                            !shouldUseDescriptionAsTitle ? (
                                                <LazyTooltip
                                                    render={
                                                        <div className="truncate text-muted-foreground">
                                                            {job.description}
                                                        </div>
                                                    }
                                                    content={job.description}
                                                />
                                            ) : null}
                                            {shouldShowJobProgress ? (
                                                <Progress
                                                    value={job.progressPercent}
                                                    aria-label={`Import progress: ${job.title}`}
                                                >
                                                    <div className="flex flex-col items-center gap-3">
                                                        <ProgressTrack className="flex-1">
                                                            <ProgressIndicator />
                                                        </ProgressTrack>
                                                        <div
                                                            className={
                                                                'inline-flex shrink-0 items-baseline min-w-14.5 justify-end'
                                                            }
                                                        >
                                                            <span>
                                                                {
                                                                    job.processedCount
                                                                }
                                                            </span>
                                                            <span className="text-muted-foreground">
                                                                {' '}
                                                                /{' '}
                                                                {job.totalCount}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </Progress>
                                            ) : null}
                                            {job.errorMessage ? (
                                                <div className="text-muted-foreground">
                                                    {job.errorMessage}
                                                </div>
                                            ) : null}
                                            {hasFailureItems ? (
                                                <Accordion
                                                    value={
                                                        job.isExpanded === true
                                                            ? ['failures']
                                                            : []
                                                    }
                                                    onValueChange={(value) => {
                                                        if (
                                                            value.includes(
                                                                'failures',
                                                            ) !==
                                                            (job.isExpanded ===
                                                                true)
                                                        )
                                                            props.onToggleFailures(
                                                                job.bulkImportJobId ??
                                                                    job.id,
                                                            )
                                                    }}
                                                >
                                                    <AccordionItem value="failures">
                                                        <div
                                                            className={cn(
                                                                'flex flex-col gap-2 overflow-hidden',
                                                            )}
                                                        >
                                                            <>
                                                                <AccordionTrigger type="button">
                                                                    <span>
                                                                        {job
                                                                            .failedItems
                                                                            ?.length ??
                                                                            0}{' '}
                                                                        failed
                                                                    </span>
                                                                </AccordionTrigger>
                                                            </>
                                                            <AccordionPanel>
                                                                <div
                                                                    className={
                                                                        'flex max-h-64 flex-col'
                                                                    }
                                                                >
                                                                    <ScrollArea
                                                                        className={
                                                                            'flex flex-col'
                                                                        }
                                                                    >
                                                                        <div
                                                                            className={
                                                                                'flex flex-col gap-2 pr-0.5'
                                                                            }
                                                                        >
                                                                            {job.failedItems?.map(
                                                                                (
                                                                                    item,
                                                                                ) => (
                                                                                    <div
                                                                                        key={
                                                                                            item.id
                                                                                        }
                                                                                        className={
                                                                                            'flex-col items-stretch gap-1 min-w-0'
                                                                                        }
                                                                                    >
                                                                                        <LazyTooltip
                                                                                            render={
                                                                                                <div className="truncate">
                                                                                                    {
                                                                                                        item.label
                                                                                                    }
                                                                                                </div>
                                                                                            }
                                                                                            content={
                                                                                                item.label
                                                                                            }
                                                                                        />
                                                                                        <div className="text-muted-foreground">
                                                                                            {
                                                                                                item.errorMessage
                                                                                            }
                                                                                        </div>
                                                                                    </div>
                                                                                ),
                                                                            )}
                                                                        </div>
                                                                    </ScrollArea>
                                                                </div>
                                                            </AccordionPanel>
                                                        </div>
                                                    </AccordionItem>
                                                </Accordion>
                                            ) : null}
                                        </div>
                                    )
                                })}
                            </div>
                        </ScrollArea>
                    </div>
                </div>
            </PopoverPopup>
        </Popover>
    )
}

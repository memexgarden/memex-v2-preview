import { Button } from '@/features/core/ui/coss/button'
import { Input } from '@/features/core/ui/coss/input'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import { Card } from '@/features/core/ui/coss/card'
import {
    Toolbar as InlineToolbar,
    ToolbarGroup as InlineToolbarGroup,
} from '@/features/core/ui/coss/toolbar'
import { ToolbarButton } from '@/features/core/ui/coss/toolbar'
import Icon from '@/features/icons/icon'
import { DownloadIcon, PlusIcon } from '@/features/icons'

export function KindleResultsToolbar({
    disabled,
    query,
    saveButtonLabel = 'Save with Memex',
    hideExportActions = false,
    hideNewAction = false,
    onExportCsvClick,
    onExportJsonClick,
    onNewClick,
    onSaveAndSearchClick,
    onQueryChange,
}: {
    disabled?: boolean
    query: string
    saveButtonLabel?: string
    hideExportActions?: boolean
    hideNewAction?: boolean
    onExportCsvClick: () => void
    onExportJsonClick: () => void
    onNewClick: () => void
    onSaveAndSearchClick: () => void
    onQueryChange: (query: string) => void
}) {
    return (
        <InlineToolbar
            aria-label={'Kindle result actions'}
            className="flex-col justify-between md:flex-row md:items-center"
        >
            <InlineToolbarGroup className="w-full min-w-0 flex-1 flex-wrap">
                <Input
                    value={query}
                    placeholder={'Search books & highlights'}
                    aria-label={'Search books and highlights'}
                    disabled={disabled}
                    size="sm"
                    className="min-w-0 flex-1 basis-65 md:max-w-105"
                    onChange={(event) => onQueryChange(event.target.value)}
                />
                <ToolbarButton
                    render={
                        <Button
                            onClick={onSaveAndSearchClick}
                            disabled={disabled}
                            variant={'default'}
                            size={'sm'}
                        >
                            {<Icon icon={'memexLogoSolid'} />}
                            {saveButtonLabel}
                        </Button>
                    }
                />
                {!hideExportActions ? (
                    <>
                        <ToolbarButton
                            render={
                                <Button
                                    onClick={onExportCsvClick}
                                    disabled={disabled}
                                    variant={'outline'}
                                    size={'sm'}
                                >
                                    {<DownloadIcon className="shrink-0" />}
                                    {'CSV'}
                                </Button>
                            }
                        />
                        <ToolbarButton
                            render={
                                <Button
                                    onClick={onExportJsonClick}
                                    disabled={disabled}
                                    variant={'outline'}
                                    size={'sm'}
                                >
                                    {<DownloadIcon className="shrink-0" />}
                                    {'JSON'}
                                </Button>
                            }
                        />
                    </>
                ) : null}
            </InlineToolbarGroup>
            {!hideNewAction ? (
                <ToolbarButton
                    render={
                        <Button
                            onClick={onNewClick}
                            disabled={disabled}
                            variant={'outline'}
                            size={'sm'}
                        >
                            {<PlusIcon className="shrink-0" />}
                            {'New'}
                        </Button>
                    }
                />
            ) : null}
        </InlineToolbar>
    )
}

export function KindleResultsSkeleton() {
    return (
        <div
            aria-busy="true"
            aria-label="Loading Kindle results"
            className="flex flex-col gap-4 border-t pt-4"
        >
            <KindleResultsToolbar
                query=""
                disabled
                onExportCsvClick={() => undefined}
                onExportJsonClick={() => undefined}
                onNewClick={() => undefined}
                onQueryChange={() => undefined}
                onSaveAndSearchClick={() => undefined}
            />
            <Card className="min-h-155 md:max-h-190 md:flex-row md:overflow-hidden">
                <div
                    aria-hidden="true"
                    className="flex max-h-90 min-h-0 flex-col gap-3 overflow-y-auto border-b p-3 md:max-h-none md:w-3/10 md:min-w-55 md:shrink-0 md:border-e md:border-b-0"
                >
                    {Array.from({ length: 3 }, (_, index) => (
                        <div
                            key={index}
                            className="flex items-center gap-3 rounded-lg border bg-card p-3"
                        >
                            <Skeleton className="aspect-2/3 w-16 shrink-0" />
                            <div className="flex min-w-0 flex-1 flex-col gap-2">
                                <Skeleton className="h-3.5 max-w-full w-6/7" />
                                <Skeleton className="h-3.5 max-w-full w-5/8" />
                            </div>
                        </div>
                    ))}
                </div>
                <div
                    aria-hidden="true"
                    className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3 md:overflow-y-auto"
                >
                    <div className="flex items-center gap-4 rounded-lg border bg-card p-4">
                        <Skeleton className="aspect-2/3 w-20 shrink-0 sm:w-28" />
                        <div className="flex min-w-0 flex-1 flex-col gap-2">
                            <Skeleton className="h-3.5 max-w-full w-3/4" />
                            <Skeleton className="h-3.5 max-w-full w-1/2" />
                            <Skeleton className="h-3.5 max-w-full w-11/12" />
                            <Skeleton className="h-3.5 max-w-full w-5/6" />
                        </div>
                    </div>
                    <div className="flex flex-col gap-3">
                        {Array.from({ length: 4 }, (_, index) => (
                            <div
                                key={index}
                                className="flex flex-col gap-2 rounded-lg border bg-card p-4"
                            >
                                <Skeleton className="h-3.5 max-w-full w-2/5" />
                                <Skeleton className="h-3.5 max-w-full w-full" />
                                <Skeleton className="h-3.5 max-w-full w-24/25" />
                                <Skeleton className="h-3.5 max-w-full w-2/3" />
                            </div>
                        ))}
                    </div>
                </div>
            </Card>
        </div>
    )
}

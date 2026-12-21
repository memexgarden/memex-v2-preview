import { useUIContext } from '@/ui-scripts/context-provider'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { Textarea } from '@/features/core/ui/coss/textarea'
import { Button } from '@/features/core/ui/coss/button'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import { useId, type FC } from 'react'
import { Checkbox } from '@/features/core/ui/coss/checkbox'
import {
    Menu,
    MenuPopup,
    MenuItem,
} from '@/features/core/ui/components/responsive-menu'
import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import {
    SegmentedControl,
    SegmentedControlItem,
} from '@/features/core/ui/coss/segmented-control'
import Icon from '@/features/icons/icon'

import { useLogic } from '@/features/core/logic/use-logic'
import type { KindleClippingsOutputFormat } from '@app/common/features/kindle-clippings/types'
import { SearchFilterDateTimeField } from '@/features/search/ui/search-container/date-time-picker'
import {
    KindleClippingsToolLandingLogic,
    type KindleClippingsToolLandingLogicDependencies,
} from '@/features/kindle-clippings/ui/kindle-clippings-tool-landing-logic'
import { KindleResultsSkeleton } from '@/features/kindle-clippings/ui/kindle-results-toolbar'
import { KindleResultsViewer } from './kindle-results-viewer'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { CalendarIcon, ClockIcon } from '@/features/icons'

export { KindleResultsViewer } from './kindle-results-viewer'

const FORMAT_OPTIONS = [
    {
        value: 'json',
        label: 'JSON',
        ariaLabel: 'Export JSON',
    },
    {
        value: 'csv',
        label: 'CSV',
        ariaLabel: 'Export CSV',
    },
] satisfies Array<{
    value: KindleClippingsOutputFormat
    label: string
    ariaLabel: string
}>
export interface KindleClippingsToolLandingProps {
    createLogicDependencies: () => KindleClippingsToolLandingLogicDependencies
    bgModules: Pick<BackgroundModuleRemoteInterfaces, 'errorHandling'>
}
export const KindleClippingsToolLanding: FC<
    KindleClippingsToolLandingProps
> = ({ createLogicDependencies, bgModules }) => {
    const enrichCheckboxId = useId()
    const { services } = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: KindleClippingsToolLandingLogic,
        deps: { bgModules, services: { logger: services.logger } },
        initialInputs: createLogicDependencies(),
    })
    const {
        dateFilterButtonElement,
        fromPresetButtonElement,
        toPresetButtonElement,
    } = state
    const {
        setDateFilterButtonElement,
        setFromPresetButtonElement,
        setToPresetButtonElement,
    } = logic
    const isBusy =
        state.status === 'restoring' ||
        state.status === 'parsing' ||
        state.status === 'enriching'
    const showResults = state.canExport
    const showInputForm = !showResults && !isBusy
    const fromPresetLabel =
        state.dateFilterFromPresetOptions.find(
            (option) => option.id === state.dateFilterFromPreset,
        )?.label ?? 'Custom'
    const toPresetLabel =
        state.dateFilterToPresetOptions.find(
            (option) => option.id === state.dateFilterToPreset,
        )?.label ?? 'Custom'
    const dateFromOverlay = useResponsiveOverlay({
        kind: 'menu',
        isOpen: state.isDateFilterFromPresetOpen,
        onClose: logic.onDateFilterFromPresetClose,
        targetRef: fromPresetButtonElement,
    })
    const dateToOverlay = useResponsiveOverlay({
        kind: 'menu',
        isOpen: state.isDateFilterToPresetOpen,
        onClose: logic.onDateFilterToPresetClose,
        targetRef: toPresetButtonElement,
    })
    const websiteOverlay1 = useOverlay({
        kind: 'popover',
        isOpen: state.isDateFilterOpen,
        targetRef: dateFilterButtonElement,
        placement: 'bottom-start',
        offset: 8,
        onClose: logic.onDateFilterClose,
    })
    return (
        <div className="mx-auto flex w-full max-w-280 flex-col gap-4 text-start">
            {showInputForm ? (
                <>
                    <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-2">
                        <div
                            role="presentation"
                            onDragOver={logic.onDragOver}
                            onDrop={logic.onDrop}
                            className="flex flex-col"
                        >
                            <label
                                htmlFor={'kindle-clippings-file'}
                                aria-busy={isBusy}
                                className="relative flex flex-1 min-h-55 cursor-pointer flex-col md:min-h-72 items-center justify-center gap-3 rounded-2xl border border-dashed border-input bg-muted p-8 text-center text-foreground transition-colors hover:bg-accent aria-busy:cursor-wait aria-busy:opacity-80"
                            >
                                <span className="inline-flex size-18 items-center justify-center rounded-lg border bg-background">
                                    <Icon
                                        icon="kindle"
                                        size={44}
                                        originalImage
                                        aria-hidden="true"
                                    />
                                </span>
                                <span className="font-heading text-xl font-semibold">
                                    {state.filename ??
                                        'Drop My Clippings.txt here'}
                                </span>
                                <span className="text-sm text-muted-foreground">
                                    Click to upload or paste the file contents.
                                </span>
                                <input
                                    id={'kindle-clippings-file'}
                                    type={'file'}
                                    accept={'.txt,text/plain'}
                                    onChange={logic.onInputChange}
                                    className="sr-only"
                                />
                            </label>
                        </div>

                        <Textarea
                            value={state.sourceText}
                            placeholder="Paste the contents of My Clippings.txt..."
                            rows={10}
                            aria-label="My Clippings text"
                            onChange={(event) =>
                                logic.setSourceText(event.target.value)
                            }
                        />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-3">
                            <div className="inline-flex">
                                <Button
                                    ref={setDateFilterButtonElement}
                                    onClick={logic.onDateFilterToggle}
                                    aria-pressed={state.isDateFilterOpen}
                                    aria-expanded={state.isDateFilterOpen}
                                    variant={'outline'}
                                    size={'sm'}
                                >
                                    {<CalendarIcon className="shrink-0" />}
                                    {'Date Filter'}
                                </Button>
                                {state.isDateFilterOpen ? (
                                    <Popover
                                        {...websiteOverlay1.rootProps}
                                        modal={false}
                                    >
                                        <PopoverPopup
                                            className="w-75"
                                            anchor={dateFilterButtonElement}
                                            {...websiteOverlay1.positionProps}
                                            portalProps={
                                                websiteOverlay1.portalProps
                                            }
                                            {...websiteOverlay1.popupProps}
                                            {...websiteOverlay1.focusProps}
                                        >
                                            <div className="flex flex-col gap-3 p-3">
                                                <div className="text-sm font-semibold text-foreground">
                                                    Date Filter
                                                </div>
                                                <div className="flex flex-col gap-2">
                                                    <Button
                                                        ref={
                                                            setFromPresetButtonElement
                                                        }
                                                        onClick={
                                                            logic.onDateFilterFromPresetToggle
                                                        }
                                                        aria-expanded={
                                                            state.isDateFilterFromPresetOpen
                                                        }
                                                        variant={'outline'}
                                                        size={'sm'}
                                                    >
                                                        {
                                                            <ClockIcon className="shrink-0" />
                                                        }
                                                        {fromPresetLabel}
                                                    </Button>
                                                    {state.isDateFilterFromPresetOpen &&
                                                    fromPresetButtonElement ? (
                                                        <Menu
                                                            {...dateFromOverlay.rootProps}
                                                            modal={false}
                                                        >
                                                            <MenuPopup
                                                                anchor={
                                                                    fromPresetButtonElement
                                                                }
                                                                {...dateFromOverlay.positionProps}
                                                                portalProps={
                                                                    dateFromOverlay.portalProps
                                                                }
                                                                {...dateFromOverlay.popupProps}
                                                                {...dateFromOverlay.focusProps}
                                                                {...dateFromOverlay.menuPopupProps}
                                                                aria-label="Start date presets"
                                                            >
                                                                {state.dateFilterFromPresetOptions.map(
                                                                    (
                                                                        option,
                                                                    ) => (
                                                                        <MenuItem
                                                                            key={
                                                                                option.id
                                                                            }
                                                                            onClick={() =>
                                                                                logic.setDateFilterFromPreset(
                                                                                    option.id,
                                                                                )
                                                                            }
                                                                        >
                                                                            {
                                                                                option.label
                                                                            }
                                                                        </MenuItem>
                                                                    ),
                                                                )}
                                                            </MenuPopup>
                                                        </Menu>
                                                    ) : null}
                                                    <SearchFilterDateTimeField
                                                        label="From"
                                                        placeholder="Start date and time"
                                                        value={
                                                            state.dateFilterFromTimestamp
                                                        }
                                                        onChange={
                                                            logic.setDateFilterFromTimestamp
                                                        }
                                                        pickerMode="custom"
                                                    />
                                                </div>
                                                <div className="flex flex-col gap-2">
                                                    <Button
                                                        ref={
                                                            setToPresetButtonElement
                                                        }
                                                        onClick={
                                                            logic.onDateFilterToPresetToggle
                                                        }
                                                        aria-expanded={
                                                            state.isDateFilterToPresetOpen
                                                        }
                                                        variant={'outline'}
                                                        size={'sm'}
                                                    >
                                                        {
                                                            <ClockIcon className="shrink-0" />
                                                        }
                                                        {toPresetLabel}
                                                    </Button>
                                                    {state.isDateFilterToPresetOpen &&
                                                    toPresetButtonElement ? (
                                                        <Menu
                                                            {...dateToOverlay.rootProps}
                                                            modal={false}
                                                        >
                                                            <MenuPopup
                                                                anchor={
                                                                    toPresetButtonElement
                                                                }
                                                                {...dateToOverlay.positionProps}
                                                                portalProps={
                                                                    dateToOverlay.portalProps
                                                                }
                                                                {...dateToOverlay.popupProps}
                                                                {...dateToOverlay.focusProps}
                                                                {...dateToOverlay.menuPopupProps}
                                                                aria-label="End date presets"
                                                            >
                                                                {state.dateFilterToPresetOptions.map(
                                                                    (
                                                                        option,
                                                                    ) => (
                                                                        <MenuItem
                                                                            key={
                                                                                option.id
                                                                            }
                                                                            onClick={() =>
                                                                                logic.setDateFilterToPreset(
                                                                                    option.id,
                                                                                )
                                                                            }
                                                                        >
                                                                            {
                                                                                option.label
                                                                            }
                                                                        </MenuItem>
                                                                    ),
                                                                )}
                                                            </MenuPopup>
                                                        </Menu>
                                                    ) : null}
                                                    <SearchFilterDateTimeField
                                                        label="To"
                                                        placeholder="End date and time"
                                                        value={
                                                            state.dateFilterToTimestamp
                                                        }
                                                        onChange={
                                                            logic.setDateFilterToTimestamp
                                                        }
                                                        pickerMode="custom"
                                                    />
                                                </div>
                                            </div>
                                        </PopoverPopup>
                                    </Popover>
                                ) : null}
                            </div>
                            <SegmentedControl
                                aria-label="Kindle clipping export format"
                                size="sm"
                            >
                                {FORMAT_OPTIONS.map((option) => (
                                    <SegmentedControlItem
                                        key={option.value}
                                        aria-label={option.ariaLabel}
                                        aria-pressed={
                                            state.format === option.value
                                        }
                                        data-checked={
                                            state.format === option.value
                                                ? ''
                                                : undefined
                                        }
                                        onClick={() =>
                                            logic.selectFormat(option.value)
                                        }
                                    >
                                        {option.label}
                                    </SegmentedControlItem>
                                ))}
                            </SegmentedControl>

                            <LazyTooltip
                                render={<span className="inline-flex" />}
                                placement={'top'}
                                content={
                                    'If available: Cover image, ISBN, Description, Full Author List.'
                                }
                            >
                                <label
                                    htmlFor={enrichCheckboxId}
                                    className="inline-flex items-center gap-2"
                                >
                                    <Checkbox
                                        id={enrichCheckboxId}
                                        checked={state.shouldEnrich}
                                        onCheckedChange={logic.onEnrichChange}
                                    />
                                    Enrich Book Metadata
                                </label>
                            </LazyTooltip>
                        </div>
                        <Button
                            onClick={logic.onParseClick}
                            variant={'default'}
                            size={'lg'}
                        >
                            {'Parse clippings'}
                        </Button>
                    </div>
                </>
            ) : null}

            {state.error ? (
                <Alert role="alert" variant="error">
                    {state.error}
                </Alert>
            ) : null}
            {state.notice ? (
                <Alert variant="info" role="status">
                    {state.notice}
                </Alert>
            ) : null}
            {state.saveTimestampError ? (
                <Alert variant="error">
                    <AlertDescription>
                        {state.saveTimestampError}
                    </AlertDescription>
                </Alert>
            ) : null}
            {(state.saveAndSearchError ?? state.persistImportError) ? (
                <Alert variant="error">
                    <AlertDescription>
                        {state.saveAndSearchError ?? state.persistImportError}
                    </AlertDescription>
                </Alert>
            ) : null}

            {isBusy ? (
                <KindleResultsSkeleton />
            ) : showResults ? (
                <KindleResultsViewer
                    disabled={state.saveAndSearchState === 'running'}
                    visibleBooks={state.visibleBooks}
                    query={state.query}
                    selectedBook={state.selectedBook}
                    selectedBookKey={state.selectedBookKey}
                    resultCardContext={state.resultCardContext}
                    resultEntities={state.resultEntities}
                    visibleClippingEntities={state.visibleClippingEntities}
                    onExportCsvClick={logic.onDownloadCsvClick}
                    onExportJsonClick={logic.onDownloadJsonClick}
                    onNewClick={logic.onNewClick}
                    onSaveAndSearchClick={logic.onSaveAndSearchClick}
                    onQueryChange={logic.setQuery}
                    onSelectedBookKeyChange={logic.setSelectedBookKey}
                />
            ) : null}
        </div>
    )
}

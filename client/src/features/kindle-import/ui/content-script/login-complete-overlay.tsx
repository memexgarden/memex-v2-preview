import { useUIContext } from '@/ui-scripts/context-provider'
import { CardTitle } from '@/features/core/ui/coss/card'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import Icon from '@/features/icons/icon'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { useOverlay } from '@/features/core/ui/components/overlay'

import { useLogic } from '@/features/core/logic/use-logic'

import {
    Select,
    SelectTrigger,
    SelectValue,
    SelectPopup,
    SelectItem,
} from '@/features/core/ui/components/responsive-select'
import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'

import { Dialog, DialogPopup } from '@/features/core/ui/coss/dialog'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import type { KindleImportBridgeServiceInterface } from '../../services/import-bridge'
import { KindleLoginCompleteOverlayLogic } from './login-complete-overlay-logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { ChevronsRightIcon, XIcon } from '@/features/icons'

const SYNC_FREQUENCY_OPTIONS = [
    { label: 'Sync every 1h', value: 24 },
    { label: 'Sync every 6h', value: 4 },
    { label: 'Sync every day', value: 1 },
]

export interface KindleLoginCompleteOverlayProps {
    bgModules: Pick<
        BackgroundModuleRemoteInterfaces,
        'kindleImport' | 'errorHandling'
    >
    bridgeService: KindleImportBridgeServiceInterface
    displayMode?: 'onboarding' | 'popup'
    initialLastSyncAt?: string | null
    marketplaceDomain?: string
    portalContainer?: 'shadow-root' | 'document-body'
    portalRoot?: HTMLElement | ShadowRoot | null
    onFirstSyncStarted?: (input: {
        marketplaceDomain?: string
        syncsPerDay: number
    }) => void
    onClose: () => void
}

export const KindleLoginCompleteOverlay = (
    props: KindleLoginCompleteOverlayProps,
) => {
    const overlay = useOverlay({
        kind: 'dialog',
        isOpen: true,
        onClose: props.onClose,
        documentSurface: 'injected',
        portalContainer:
            props.portalRoot ??
            (props.portalContainer === 'shadow-root'
                ? undefined
                : document.body),
        closeOnClickOutside: props.displayMode !== 'popup',
        shouldClose: () => props.displayMode !== 'popup',
    })
    return (
        <Dialog {...overlay.rootProps} modal={false}>
            <DialogPopup
                portalProps={overlay.portalProps}
                {...overlay.popupProps}
                {...overlay.focusProps}
                aria-label="Kindle sync settings"
                showCloseButton={false}
            >
                <KindleLoginCompleteOverlayContent {...props} />
            </DialogPopup>
        </Dialog>
    )
}

const KindleLoginCompleteOverlayContent = ({
    bgModules,
    bridgeService,
    displayMode = 'onboarding',
    marketplaceDomain,
    onFirstSyncStarted,
    onClose,
}: KindleLoginCompleteOverlayProps) => {
    const { services } = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: KindleLoginCompleteOverlayLogic,
        deps: {
            bgModules,
            browserWindow: window,
            services: { logger: services.logger },
        },
        inputs: {
            bridgeService,
            displayMode,
            marketplaceDomain,
            onFirstSyncStarted,
            onClose,
        },
    })

    const frequencyOverlay = useResponsiveOverlay({
        kind: 'select',
        documentSurface: 'injected',
        isOpen: state.isFrequencySelectOpen,
        onClose: logic.closeFrequencySelect,
    })
    const isStatusLoading =
        state.loadStatusState === 'pristine' ||
        state.loadStatusState === 'running'
    const error = state.loadStatusError ?? state.startSyncError
    const errorNotice = error ? (
        <Alert variant="error">
            <AlertDescription>{error}</AlertDescription>
        </Alert>
    ) : null
    if (displayMode === 'popup') {
        return (
            <div
                className={cn(
                    'flex flex-col items-center w-130 max-w-full p-8 text-center max-md:justify-center max-md:w-full max-md:min-h-full max-md:p-6',
                    undefined,
                )}
            >
                <div
                    className={cn(
                        'flex items-center justify-center gap-1 mb-3',
                        undefined,
                    )}
                >
                    <Icon icon="memexLogoSolid" size="28px" />
                    <ChevronsRightIcon size="20px" className="shrink-0" />
                    <Icon icon="kindle" size="64px" />
                </div>
                <CardTitle render={<h2 />}>
                    Syncing Kindle
                    <br />
                    Books &amp; Highlights
                </CardTitle>
                <div
                    className={cn(
                        'flex flex-col items-stretch justify-center w-full gap-3',
                        undefined,
                    )}
                >
                    <Select
                        {...frequencyOverlay.rootProps}
                        modal={false}
                        items={SYNC_FREQUENCY_OPTIONS}
                        value={state.syncsPerDay}
                        disabled={false}
                        onOpenChange={(open, details) =>
                            logic.handleFrequencySelectOpenChange(
                                open,
                                details,
                                frequencyOverlay.rootProps,
                            )
                        }
                        onValueChange={logic.selectSyncsPerDay}
                    >
                        <SelectTrigger
                            size="default"
                            aria-label={'Sync frequency'}
                            className=""
                        >
                            <SelectValue />
                        </SelectTrigger>
                        <SelectPopup
                            {...frequencyOverlay.positionProps}
                            portalProps={frequencyOverlay.portalProps}
                            {...frequencyOverlay.popupProps}
                            {...frequencyOverlay.focusProps}
                            aria-label="Sync frequency"
                            alignItemWithTrigger={false}
                        >
                            {SYNC_FREQUENCY_OPTIONS.map((option) => (
                                <SelectItem
                                    key={option.value}
                                    value={option.value}
                                >
                                    {option.label}
                                </SelectItem>
                            ))}
                        </SelectPopup>
                    </Select>
                    <Button
                        id="memex-kindle-save"
                        disabled={isStatusLoading}
                        onClick={logic.startFirstSync}
                        variant={'default'}
                        size={'default'}
                        loading={state.startSyncState === 'running'}
                        className={cn(undefined, 'w-full')}
                    >
                        {'Update Syncing Frequency'}
                    </Button>
                    {errorNotice}
                </div>
            </div>
        )
    }

    return (
        <div
            className={cn(
                'relative w-130 max-w-full p-8 max-md:w-full max-md:min-h-full max-md:p-6',
                undefined,
            )}
        >
            <div className={cn('absolute top-4 right-4', undefined)}>
                <LazyTooltip
                    render={<span className="inline-flex" />}
                    placement={'top'}
                    content={'Close'}
                >
                    <Button
                        onClick={onClose}
                        variant={'outline'}
                        size={'icon-sm'}
                        aria-label={'Close Kindle import notification'}
                    >
                        <XIcon className="shrink-0" />
                    </Button>
                </LazyTooltip>
            </div>
            <div
                className={cn(
                    'flex items-start flex-col gap-3 mb-4 pr-8',
                    undefined,
                )}
            >
                <div className={cn('flex items-center gap-1', undefined)}>
                    <Icon icon="memexLogoSolid" size="28px" />
                    <ChevronsRightIcon size="20px" className="shrink-0" />
                    <Icon icon="kindle" size="64px" />
                </div>
                <CardTitle render={<h2 />}>
                    Sync your Kindle books and highlights
                </CardTitle>
            </div>
            <p className={cn(undefined, 'text-muted-foreground', 'text-sm')}>
                Choose how often Memex should check Kindle, then start the first
                import when you are ready. Future syncs will bring in new books,
                highlights, and notes in the background.
            </p>
            <div
                className={cn(
                    'flex items-center justify-end gap-3 max-sm:items-stretch max-sm:flex-col',
                    undefined,
                )}
            >
                <div className={cn('flex-auto min-w-0', undefined)}>
                    <Select
                        {...frequencyOverlay.rootProps}
                        modal={false}
                        items={SYNC_FREQUENCY_OPTIONS}
                        value={state.syncsPerDay}
                        disabled={false}
                        onOpenChange={(open, details) =>
                            logic.handleFrequencySelectOpenChange(
                                open,
                                details,
                                frequencyOverlay.rootProps,
                            )
                        }
                        onValueChange={logic.selectSyncsPerDay}
                    >
                        <SelectTrigger
                            size="default"
                            aria-label={'Sync frequency'}
                            className=""
                        >
                            <SelectValue />
                        </SelectTrigger>
                        <SelectPopup
                            {...frequencyOverlay.positionProps}
                            portalProps={frequencyOverlay.portalProps}
                            {...frequencyOverlay.popupProps}
                            {...frequencyOverlay.focusProps}
                            aria-label="Sync frequency"
                            alignItemWithTrigger={false}
                        >
                            {SYNC_FREQUENCY_OPTIONS.map((option) => (
                                <SelectItem
                                    key={option.value}
                                    value={option.value}
                                >
                                    {option.label}
                                </SelectItem>
                            ))}
                        </SelectPopup>
                    </Select>
                </div>
                <div className={cn('flex-none', undefined)}>
                    <Button
                        id="memex-kindle-save"
                        disabled={isStatusLoading}
                        onClick={logic.startFirstSync}
                        variant={'default'}
                        size={'default'}
                        loading={state.startSyncState === 'running'}
                    >
                        {'Start first sync'}
                    </Button>
                </div>
            </div>
            {errorNotice}
        </div>
    )
}

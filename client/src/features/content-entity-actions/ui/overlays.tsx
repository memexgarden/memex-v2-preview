import {
    Sheet,
    SheetPopup,
    SheetHeader,
    SheetTitle,
    SheetPanel,
} from '@/features/core/ui/coss/sheet'
import { useOverlay } from '@/features/core/ui/components/overlay'
import {
    Dialog,
    DialogPopup,
    DialogHeader,
    DialogTitle,
    DialogPanel,
} from '@/features/core/ui/coss/dialog'
import { useFullScreenOverlayContext } from '@/features/global-ui-state/ui/full-screen-overlay'
import {
    cloneElement,
    type HTMLAttributes,
    type ReactElement,
    type ReactNode,
} from 'react'
import { TagPicker } from '@/features/tag-picker/ui'
import type {
    NotesListSourceContext,
    NotesSidebarSection,
} from '@/features/notes-list/types'
import type { DashboardViewType } from '@/features/dashboard/utils/get-dashboard-view-state'
import { MobileBottomSheetPortal } from '@/features/mobile-bottom-sheet'
import {
    SmallScreenSidebarShell,
    type SmallScreenSidebarShellProps,
} from '@/features/contextual-actions/ui'
import { useLogic } from '@/features/core/logic/use-logic'
import { ContentEntityNotesOverlayLogic } from './overlays-logic'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { lazySurface } from '@/features/global-ui-state/ui/full-screen-overlay/lazy-surface'

const NotesSidebarSurface = lazySurface(
    async () => (await import('@/features/notes-list/ui')).NotesSidebarSurface,
)

export interface ContentEntityOverlayFrameProps {
    isMobile: boolean
    isOpen: boolean
    title: string
    mobilePlacement?: 'viewport' | 'container'
    mobileCloseButtonPlacement?: SmallScreenSidebarShellProps['closeButtonPlacement']
    mobileTitle?: ReactNode
    mobileRightAction?: ReactNode
    mobileBackAriaLabel?: string
    mobileBottomInset?: string
    includeBottomSafeArea?: boolean
    hideDesktopHeader?: boolean
    desktopLayout?: 'side-panel' | 'centered'
    contentOwnsScroll?: boolean
    ariaLabel: string
    zIndex?: number
    onClose: () => void
    shouldClose?: () => boolean
    children: ReactNode
}
export interface ContentEntityNotesOverlayProps {
    isMobile: boolean
    isOpen: boolean
    contentEntityId: string
    title?: string
    mobilePlacement?: ContentEntityOverlayFrameProps['mobilePlacement']
    mobileCloseButtonPlacement?: ContentEntityOverlayFrameProps['mobileCloseButtonPlacement']
    initialEditNoteId?: string
    initialSidebarSection?: NotesSidebarSection
    forceLoadRequestKey?: number
    mobileBottomInset?: string
    includeBottomSafeArea?: boolean
    dashboardViewType?: DashboardViewType
    canNavigateBack?: boolean
    onNavigateBack?: () => void
    sourceContext?: NotesListSourceContext
    onSourceContextChange?: (sourceContext?: NotesListSourceContext) => void
    onOpenNestedNotes?: (
        contentEntityId: string,
        sourceContext?: NotesListSourceContext,
    ) => void
    onClose: () => void
    shouldClose?: () => boolean
}
export interface ContentEntityTagPickerOverlayProps {
    contentId: string
    isOpen?: boolean
    title?: string
    fullscreen?: boolean
    renderAsBottomSheet?: boolean
    portalContainer?: 'shadow-root' | 'document-body'
    bottomSheetPortalContainer?: Element | DocumentFragment | null
    mobileBottomInset?: string
    includeBottomSafeArea?: boolean
    onClose: () => void
}
export const ContentEntityOverlayFrame = (
    props: ContentEntityOverlayFrameProps,
) => {
    const centered = props.desktopLayout === 'centered'
    const DesktopSurface = centered ? Dialog : Sheet
    const Popup = centered ? DialogPopup : SheetPopup
    const Header = centered ? DialogHeader : SheetHeader
    const Title = centered ? DialogTitle : SheetTitle
    const dialogOverlay1Context = useFullScreenOverlayContext()
    const dialogOverlay1 = useOverlay({
        kind: props.desktopLayout === 'centered' ? 'dialog' : 'sheet',
        isOpen: props.isOpen,
        onClose: props.onClose,
        shouldClose: () => props.shouldClose?.() !== false,
        closeOnClickOutside: true,
        closeOnFocusOut: false,
        restoreFocus: true,
        disableOverlayRegistration: false,
        portalContainer: dialogOverlay1Context.shadowRoot,
        documentSurface: undefined,
        zIndex: props.zIndex,
    })
    if (props.isMobile) {
        return (
            <MobileOverlayFrame
                data-dashboard-overlay="true"
                data-mobile-overlay-placement={
                    props.mobilePlacement ?? 'viewport'
                }
                data-mobile-close-button-placement={
                    props.mobileCloseButtonPlacement ?? 'rightClose'
                }
                placement={props.mobilePlacement ?? 'viewport'}
                isOpen={props.isOpen}
                zIndex={props.zIndex}
                ariaLabel={props.ariaLabel}
                onClose={props.onClose}
                shouldClose={props.shouldClose}
                data-active={props.isOpen ? 'true' : 'false'}
            >
                <div
                    className={cn(
                        'flex min-h-0 flex-1 flex-col overflow-hidden',
                        props.mobilePlacement === 'container' &&
                            'absolute inset-0',
                    )}
                >
                    <SmallScreenSidebarShell
                        title={props.mobileTitle ?? props.title}
                        onBack={props.onClose}
                        backAriaLabel={
                            props.mobileBackAriaLabel ??
                            `Close ${props.ariaLabel.toLowerCase()}`
                        }
                        closeButtonPlacement={
                            props.mobileCloseButtonPlacement ?? 'rightClose'
                        }
                        rightAction={props.mobileRightAction}
                        footerInset={props.mobileBottomInset}
                        includeBottomSafeArea={props.includeBottomSafeArea}
                    >
                        {props.children}
                    </SmallScreenSidebarShell>
                </div>
            </MobileOverlayFrame>
        )
    }

    return (
        <DesktopSurface
            {...dialogOverlay1.rootProps}
            modal={dialogOverlay1.modal}
        >
            <Popup
                {...dialogOverlay1.popupProps}
                {...dialogOverlay1.focusProps}
                portalProps={dialogOverlay1.portalProps}
                aria-label={props.ariaLabel}
                showCloseButton={props.hideDesktopHeader !== true}
                closeProps={{
                    'aria-label': `Close ${props.ariaLabel.toLowerCase()}`,
                }}
                className={
                    centered
                        ? 'h-184 max-h-full max-w-6xl max-sm:h-full'
                        : undefined
                }
            >
                <div
                    data-dashboard-overlay="true"
                    className="flex min-h-0 flex-1 flex-col"
                >
                    {props.hideDesktopHeader !== true ? (
                        <Header>
                            <Title>{props.title}</Title>
                        </Header>
                    ) : null}
                    {centered ? (
                        props.children
                    ) : props.contentOwnsScroll ? (
                        <div className="min-h-0 flex-1 overflow-clip p-1">
                            {props.children}
                        </div>
                    ) : (
                        <SheetPanel className="min-h-0 flex-1">
                            {props.children}
                        </SheetPanel>
                    )}
                </div>
            </Popup>
        </DesktopSurface>
    )
}
export const ContentEntityNotesOverlay = (
    props: ContentEntityNotesOverlayProps,
) => {
    const logicInputs1 = {
        contentEntityId: props.contentEntityId,
        onNavigateBack: props.onNavigateBack,
        onOpenNestedNotes: props.onOpenNestedNotes,
        onSourceContextChange: props.onSourceContextChange,
    }
    const { logic, state } = useLogic({
        LogicClass: ContentEntityNotesOverlayLogic,
        deps: {},
        inputs: logicInputs1,
    })
    const hasLocalNestedNotes =
        props.onOpenNestedNotes == null && state.localNestedStack.length > 0
    const displayedContentEntityId = hasLocalNestedNotes
        ? state.localNestedStack[state.localNestedStack.length - 1]!
        : props.contentEntityId
    const displayedSourceContext = hasLocalNestedNotes
        ? state.localNestedSourceContexts[displayedContentEntityId]
        : props.sourceContext
    const canNavigateBack =
        props.canNavigateBack === true || hasLocalNestedNotes
    return (
        <ContentEntityOverlayFrame
            isMobile={props.isMobile}
            isOpen={props.isOpen}
            title="Notes"
            mobilePlacement={props.mobilePlacement}
            mobileCloseButtonPlacement={props.mobileCloseButtonPlacement}
            mobileTitle={props.title ?? 'Notes'}
            mobileBottomInset={props.mobileBottomInset}
            includeBottomSafeArea={props.includeBottomSafeArea}
            hideDesktopHeader
            contentOwnsScroll
            ariaLabel="Notes"
            onClose={props.onClose}
            shouldClose={props.shouldClose}
        >
            <div className="flex-1 h-full w-full">
                <NotesSidebarSurface
                    contentEntityId={displayedContentEntityId}
                    title={hasLocalNestedNotes ? undefined : props.title}
                    sourceContext={displayedSourceContext}
                    forceLoadRequestKey={
                        hasLocalNestedNotes
                            ? undefined
                            : props.forceLoadRequestKey
                    }
                    initialEditNoteId={
                        hasLocalNestedNotes
                            ? undefined
                            : props.initialEditNoteId
                    }
                    initialSidebarSection={
                        hasLocalNestedNotes
                            ? undefined
                            : props.initialSidebarSection
                    }
                    canNavigateBack={canNavigateBack}
                    onNavigateBack={logic.navigateBack}
                    onSourceContextChange={logic.handleSourceContextChange}
                    onOpenNestedNotes={logic.openNestedNotes}
                    dashboardViewType={props.dashboardViewType}
                />
            </div>
        </ContentEntityOverlayFrame>
    )
}
export const ContentEntityTagPickerOverlay = (
    props: ContentEntityTagPickerOverlayProps,
) => {
    const tagPicker = (
        <TagPicker
            noPopout
            fullscreen={props.fullscreen || props.renderAsBottomSheet}
            fullscreenTitle={props.title ?? 'Tags'}
            fullscreenHeaderMode="rightClose"
            hideFullscreenHeader={props.renderAsBottomSheet}
            fullscreenFooterInset={props.mobileBottomInset}
            includeBottomSafeArea={props.includeBottomSafeArea}
            contentIds={[props.contentId]}
            onEscape={props.onClose}
        />
    )
    const rendersBottomSheet =
        props.renderAsBottomSheet === true &&
        props.bottomSheetPortalContainer != null
    const dialogOverlay2Context = useFullScreenOverlayContext()
    const dialogOverlay2 = useOverlay({
        kind: 'dialog',
        // The sheet and the inset frame bring their own overlay. An open dialog overlay without a popup counts every press inside them as outside and closes the picker.
        isOpen:
            !rendersBottomSheet &&
            !props.mobileBottomInset &&
            props.isOpen !== false,
        onClose: props.onClose,
        shouldClose: () => (() => true)(),
        closeOnClickOutside: true,
        closeOnFocusOut: false,
        restoreFocus: true,
        disableOverlayRegistration: false,
        portalToDocumentBody: props.portalContainer === 'document-body',
        portalContainer:
            props.portalContainer === 'document-body'
                ? undefined
                : dialogOverlay2Context.shadowRoot,
        documentSurface: undefined,
        zIndex: undefined,
    })
    if (rendersBottomSheet && props.bottomSheetPortalContainer != null) {
        return (
            <MobileBottomSheetPortal
                portalContainer={props.bottomSheetPortalContainer}
                ariaLabel={props.title ?? 'Tags'}
                panelHeight="74vh"
                contentVariant="content"
                bodyPadding="none"
                // The picker's list scrolls. A scrolling sheet gives it no height limit, so it would render every tag.
                scrollable={false}
                onClose={props.onClose}
            >
                {tagPicker}
            </MobileBottomSheetPortal>
        )
    }
    if (props.mobileBottomInset) {
        return (
            <MobileOverlayFrame
                data-dashboard-overlay="true"
                data-mobile-overlay-placement="viewport"
                placement="viewport"
                isOpen={props.isOpen ?? true}
                ariaLabel={props.title ?? 'Tags'}
                onClose={props.onClose}
                data-active={props.isOpen === false ? 'false' : 'true'}
            >
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                    {tagPicker}
                </div>
            </MobileOverlayFrame>
        )
    }

    return (
        <Dialog {...dialogOverlay2.rootProps} modal={dialogOverlay2.modal}>
            <DialogPopup
                {...dialogOverlay2.popupProps}
                {...dialogOverlay2.focusProps}
                portalProps={dialogOverlay2.portalProps}
                aria-label={props.title ?? 'Tags'}
                showCloseButton={false}
                className={cn(props.fullscreen && 'h-full')}
            >
                {props.fullscreen ? (
                    // The picker's list needs a height limit, or it renders every tag.
                    <div className="relative min-h-0 flex-1">
                        <div className="absolute inset-0">{tagPicker}</div>
                    </div>
                ) : (
                    <DialogPanel>{tagPicker}</DialogPanel>
                )}
            </DialogPopup>
        </Dialog>
    )
}
function MobileOverlayFrame(
    props: {
        placement: 'viewport' | 'container'
        isOpen: boolean
        zIndex?: number
        ariaLabel: string
        onClose: () => void
        shouldClose?: () => boolean
        children: ReactElement<HTMLAttributes<HTMLElement>>
    } & Omit<HTMLAttributes<HTMLDivElement>, 'onClose' | 'children'>,
) {
    const {
        placement,
        isOpen,
        zIndex,
        ariaLabel,
        onClose,
        shouldClose,
        children,
        ...attributes
    } = props
    const dialogOverlay3Context = useFullScreenOverlayContext()
    const dialogOverlay3 = useOverlay({
        kind: 'dialog',
        isOpen: isOpen,
        onClose: onClose,
        shouldClose: () => shouldClose?.() !== false,
        closeOnClickOutside: true,
        closeOnFocusOut: false,
        restoreFocus: true,
        disableOverlayRegistration: false,
        portalContainer: dialogOverlay3Context.shadowRoot,
        documentSurface: undefined,
        zIndex: zIndex,
    })
    if (placement === 'container') {
        return (
            <div
                {...attributes}
                className={cn(
                    'absolute inset-0',
                    isOpen
                        ? 'block pointer-events-auto'
                        : 'hidden pointer-events-none',
                )}
                style={{ zIndex: zIndex ?? 130 }}
                aria-hidden={!isOpen}
                data-active={isOpen ? 'true' : 'false'}
                data-dashboard-overlay="true"
            >
                {children}
            </div>
        )
    }

    return (
        <Dialog {...dialogOverlay3.rootProps} modal={dialogOverlay3.modal}>
            <DialogPopup
                {...dialogOverlay3.popupProps}
                {...dialogOverlay3.focusProps}
                portalProps={dialogOverlay3.portalProps}
                aria-label={ariaLabel}
                showCloseButton={false}
            >
                {cloneElement(children, attributes)}
            </DialogPopup>
        </Dialog>
    )
}

import { useDomHost } from '@/features/core/logic/dom-host'
import { GlassButton } from '@/features/core/ui/project-registry/overlay-button/glass'
import {
    useDashboardImportProgress,
    getDashboardAddContentMenuItems,
} from './action-bar'
import { useDashboardActionBarLogicInputs } from '../action-bar/global-subscriptions'
import { DashboardActionBarLogic } from '../action-bar/logic'
import {
    ADD_CONTENT_FINISHED_IMPORT_DESCRIPTION,
    DashboardImportProgressButton,
} from './import-progress-button'
import { DashboardUpdateButton } from './dashboard-update-button'
import { MOBILE_GLASS_TOP_ICON_CLASS } from '@/features/core/ui/mobile-glass'
import { useLogic } from '@/features/core/logic/use-logic'
import { useUIContext } from '@/ui-scripts/context-provider'
import {
    AutoTaggingManagerOverlay,
    TagPicker,
    DashboardAddContentOverlay,
    DashboardAddContentMenuPopout,
    DashboardImportProgressPopout,
} from '../action-bar/lazy-overlays'
import { type DashboardActionMode } from '../utils/dashboard-overlay-meta'
import { ArrowLeftIcon, EllipsisIcon } from '@/features/icons'

export const DashboardMobileActionFooter = (props: {
    activeMode: DashboardActionMode | null
    isMobileAppWebView: boolean
    onSelectMode: (mode: DashboardActionMode) => void
    onOpenFileDropOverlay: () => void
    onCreateView: () => void
    onOpenSettings: () => void
    setLeadingHostElement: (element: HTMLDivElement | null) => void
    setTrailingHostElement: (element: HTMLDivElement | null) => void
}) => {
    const context = useUIContext()
    const { setLeadingHostElement, setTrailingHostElement } = props
    const ownedLogicInputs3 = useDashboardActionBarLogicInputs(context)
    const { logic, state } = useLogic({
        LogicClass: DashboardActionBarLogic,
        deps: {
            services: context.services,
            bgModules: context.bgModules,
            storage: context.storage,
            globalLogic: context.globalLogic,
            connectsShortcuts: true,
        },
        inputs: {
            ...ownedLogicInputs3,
            canUseAddContentShortcuts: false,
            onOpenFileDropOverlay: props.onOpenFileDropOverlay,
            onCreateView: props.onCreateView,
        },
    })
    const { closeAddContentMenu, closeAutoTaggingManager } = logic
    const addContentMenuTargetElement = useDomHost(
        logic.addContentMenuAnchor,
        state.isAddContentMenuOpen,
    )
    const { attach: setAddContentMenuTargetElement } =
        logic.addContentMenuAnchor
    const dashboardImportProgress = useDashboardImportProgress(
        context.globalLogic,
    )
    const hideDashboardImportProgress = () =>
        logic.hideDashboardImportProgress()
    const addContentMenuItems = getDashboardAddContentMenuItems(logic)
    return (
        <>
            <nav
                aria-label="Dashboard actions"
                className={
                    'pointer-events-none fixed left-0 right-0 top-0 z-120 flex items-center justify-between gap-2 px-3 pb-2'
                }
                style={{
                    paddingTop: 'calc(8px + env(safe-area-inset-top, 0px))',
                }}
            >
                <div className={'flex items-center gap-2'}>
                    {props.activeMode === 'ask' ? (
                        <GlassButton
                            onClick={() => props.onSelectMode('search')}
                            className={
                                'pointer-events-auto min-w-0 self-center'
                            }
                            size="top-bar"
                            aria-label="Back to search"
                        >
                            <ArrowLeftIcon
                                className={MOBILE_GLASS_TOP_ICON_CLASS}
                            />
                        </GlassButton>
                    ) : (
                        <div
                            data-dashboard-add-content-import-anchor="true"
                            ref={setAddContentMenuTargetElement}
                            className={
                                'pointer-events-auto self-center flex items-center justify-center'
                            }
                        >
                            <DashboardImportProgressButton
                                isGlass
                                progress={dashboardImportProgress}
                                ariaLabel="Add content"
                                finishedAriaDescription={
                                    ADD_CONTENT_FINISHED_IMPORT_DESCRIPTION
                                }
                                onClick={() =>
                                    logic.triggerAddContentButton(
                                        dashboardImportProgress,
                                    )
                                }
                            />
                        </div>
                    )}
                    <div className={'pointer-events-auto empty:hidden'}>
                        <DashboardUpdateButton
                            errorHandling={context.bgModules.errorHandling}
                            whenReady={
                                context.globalLogic.whenDeferredBootReleased
                            }
                        />
                    </div>
                    <div
                        ref={setLeadingHostElement}
                        className={
                            'pointer-events-auto flex items-center gap-2 empty:hidden'
                        }
                    />
                </div>
                <div className={'pointer-events-auto flex items-center gap-2'}>
                    <div
                        ref={setTrailingHostElement}
                        className={'flex items-center gap-2 empty:hidden'}
                    />
                    <GlassButton
                        onClick={props.onOpenSettings}
                        className={'min-w-0 self-center'}
                        size="top-bar"
                        aria-label="Settings"
                    >
                        {
                            <EllipsisIcon
                                className={MOBILE_GLASS_TOP_ICON_CLASS}
                            />
                        }
                    </GlassButton>
                </div>
            </nav>
            {state.isAddContentMenuOpen && (
                <DashboardAddContentMenuPopout
                    isOpen={state.isAddContentMenuOpen}
                    targetElement={addContentMenuTargetElement}
                    placement="bottom-start"
                    onClose={closeAddContentMenu}
                    items={addContentMenuItems}
                />
            )}
            {state.isAddContentOpen && (
                <DashboardAddContentOverlay
                    isMobile
                    logic={logic}
                    state={state}
                />
            )}
            {state.isAutoTaggingManagerOpen && (
                <AutoTaggingManagerOverlay
                    isOpen={state.isAutoTaggingManagerOpen}
                    initialCreateRule
                    renderAsBottomSheet
                    portalContainer={document.body}
                    renderTagPicker={TagPicker}
                    onClose={closeAutoTaggingManager}
                />
            )}
            {dashboardImportProgress ? (
                <DashboardImportProgressPopout
                    progress={dashboardImportProgress}
                    onToggleFailures={
                        context.globalLogic.toggleSaveContentBulkImportFailures
                    }
                    onHide={hideDashboardImportProgress}
                />
            ) : null}
        </>
    )
}

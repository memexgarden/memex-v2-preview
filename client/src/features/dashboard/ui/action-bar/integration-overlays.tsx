import { useOverlay } from '@/features/core/ui/components/overlay'
import { Button } from '@/features/core/ui/coss/button'
import Icon from '@/features/icons/icon'
import {
    Dialog,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogPanel,
    DialogPopup,
    DialogTitle,
} from '@/features/core/ui/coss/dialog'
import { CHROME_WEBSTORE_DOWNLOAD_URL } from '@/features/onboarding/download-target'
import { AgentPluginSetup } from '@/features/external-agent-handoff/ui/agent-plugin-setup'
import { MobileBottomSheetPortal } from '@/features/mobile-bottom-sheet'
import type { DashboardActionBarLogic } from '../../action-bar/logic'

export const DashboardKindleInstallOverlay = (props: {
    logic: DashboardActionBarLogic
    state: DashboardActionBarLogic['state']
}) => {
    const dialogOverlay0 = useOverlay({
        kind: 'dialog',
        isOpen: props.state.isKindleInstallOverlayOpen,
        onClose: props.logic.closeKindleInstallOverlay,
        portalToDocumentBody: true,
        zIndex: 1500,
    })

    if (!props.state.isKindleInstallOverlayOpen) {
        return null
    }
    return (
        <Dialog {...dialogOverlay0.rootProps} {...dialogOverlay0.modalProps}>
            <DialogPopup
                portalProps={dialogOverlay0.portalProps}
                {...dialogOverlay0.popupProps}
                {...dialogOverlay0.focusProps}
                aria-label={'Install Kindle importer'}
                showCloseButton={false}
                bottomStickOnMobile={false}
                className="w-full max-w-lg"
            >
                <DialogHeader>
                    <DialogTitle>Install the Memex extension</DialogTitle>
                </DialogHeader>
                <DialogPanel>
                    <DialogDescription>
                        Kindle import runs from the browser extension so it can
                        use your current Amazon session without asking for
                        credentials. Install or enable the extension, then come
                        back to Integrations and click Kindle again.
                    </DialogDescription>
                </DialogPanel>
                <DialogFooter variant="bare">
                    <Button
                        onClick={props.logic.closeKindleInstallOverlay}
                        variant={'ghost'}
                        size="sm"
                    >
                        {'Close'}
                    </Button>
                    <Button
                        onClick={() => {
                            window.open(
                                CHROME_WEBSTORE_DOWNLOAD_URL,
                                '_blank',
                                'noopener,noreferrer',
                            )
                        }}
                        variant={'default'}
                        size="sm"
                    >
                        {<Icon icon="chromeMonochrome" />}
                        {'Install extension'}
                    </Button>
                </DialogFooter>
            </DialogPopup>
        </Dialog>
    )
}
export const DashboardAgentPluginSetupOverlay = (props: {
    isMobile: boolean
    logic: DashboardActionBarLogic
    state: DashboardActionBarLogic['state']
}) => {
    const dialogOverlay1 = useOverlay({
        kind: 'dialog',
        isOpen: props.state.activeAgentPluginSetup != null && !props.isMobile,
        onClose: props.logic.closeAgentPluginSetup,
        portalToDocumentBody: true,
        zIndex: 1500,
    })

    const agentPlugin = props.state.activeAgentPluginSetup
    if (!agentPlugin) {
        return null
    }
    if (props.isMobile && typeof document !== 'undefined') {
        return (
            <MobileBottomSheetPortal
                portalContainer={document.body}
                ariaLabel={'Set up an AI agent connector'}
                contentVariant="content"
                bodyPadding="none"
                onClose={props.logic.closeAgentPluginSetup}
            >
                <AgentPluginSetup
                    key={agentPlugin}
                    source="dashboard-ask"
                    initialAgentPlugin={agentPlugin}
                    useExternalAppSetupForGrok
                    isMobile
                    onClose={props.logic.closeAgentPluginSetup}
                />
            </MobileBottomSheetPortal>
        )
    }
    return (
        <Dialog {...dialogOverlay1.rootProps} {...dialogOverlay1.modalProps}>
            <DialogPopup
                portalProps={dialogOverlay1.portalProps}
                {...dialogOverlay1.popupProps}
                {...dialogOverlay1.focusProps}
                aria-label={'Set up an AI agent connector'}
                showCloseButton={false}
            >
                <AgentPluginSetup
                    key={agentPlugin}
                    source="dashboard-ask"
                    initialAgentPlugin={agentPlugin}
                    useExternalAppSetupForGrok
                    onClose={props.logic.closeAgentPluginSetup}
                />
            </DialogPopup>
        </Dialog>
    )
}
export const DashboardKindleImportStartingOverlay = (props: {
    logic: DashboardActionBarLogic
    state: DashboardActionBarLogic['state']
}) => {
    const dialogOverlay2 = useOverlay({
        kind: 'dialog',
        isOpen: props.state.isKindleImportStartingOverlayOpen,
        onClose: props.logic.closeKindleImportStartingOverlay,
        portalToDocumentBody: true,
        zIndex: 1500,
    })

    if (!props.state.isKindleImportStartingOverlayOpen) {
        return null
    }
    const hasError = props.state.kindleImportStartError != null
    return (
        <Dialog {...dialogOverlay2.rootProps} {...dialogOverlay2.modalProps}>
            <DialogPopup
                portalProps={dialogOverlay2.portalProps}
                {...dialogOverlay2.popupProps}
                {...dialogOverlay2.focusProps}
                aria-label={'Starting Kindle import'}
                showCloseButton={false}
                bottomStickOnMobile={false}
                className="w-full max-w-lg"
            >
                <DialogHeader>
                    <DialogTitle>
                        {hasError
                            ? 'Kindle import could not start'
                            : 'Kindle import is starting'}
                    </DialogTitle>
                </DialogHeader>
                <DialogPanel>
                    <div className="flex flex-col gap-4">
                        <DialogDescription>
                            {hasError
                                ? props.state.kindleImportStartError
                                : 'The Memex extension is opening Kindle Notebook in a browser tab so it can use your current Amazon session and start importing your books, highlights, and notes.'}
                        </DialogDescription>
                        {!hasError && (
                            <DialogDescription>
                                Keep the Kindle tab open while the first sync
                                starts. You will see a confirmation there once
                                Memex has access.
                            </DialogDescription>
                        )}
                    </div>
                </DialogPanel>
                <DialogFooter variant="bare">
                    <Button
                        onClick={props.logic.closeKindleImportStartingOverlay}
                        variant={'ghost'}
                        size="sm"
                    >
                        {hasError ? 'Close' : 'Got it'}
                    </Button>
                </DialogFooter>
            </DialogPopup>
        </Dialog>
    )
}

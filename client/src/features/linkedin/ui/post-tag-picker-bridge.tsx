import { useOverlay } from '@/features/core/ui/components/overlay'
import { OverlayDialog } from '@/features/core/ui/components/overlay-dialog'
import { useFullScreenOverlayContext } from '@/features/global-ui-state/ui/full-screen-overlay'
import type { EventEmitter } from '@app/common/features/core/events/event-emitter'
import { TagPicker } from '@/features/tag-picker/ui'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import type { ExtUIEvent } from '@/ui-scripts/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    LINKEDIN_TAG_PICKER_OVERLAY_Z_INDEX,
    LinkedInPostTagPickerBridgeLogic,
} from './post-tag-picker-bridge-logic'
interface LinkedInPostTagPickerBridgeProps {
    bgModules: BackgroundModuleRemoteInterfaces
    events: EventEmitter<ExtUIEvent>
}
export const LinkedInPostTagPickerBridge = (
    props: LinkedInPostTagPickerBridgeProps,
) => {
    const context = useUIContext()
    const overlayHost =
        context.shadowRoot?.host instanceof HTMLElement
            ? context.shadowRoot.host
            : null
    const { logic, state } = useLogic({
        LogicClass: LinkedInPostTagPickerBridgeLogic,
        deps: {
            storage: {},
            services: { logger: context.services.logger },
            api: {
                background: {
                    pageInteractions: props.bgModules.pageInteractions,
                },
            },
        },
        inputs: {
            events: props.events,
            now: () => Date.now(),
            overlayHost,
        },
    })
    const { request, savingTagId } = state
    const dialogOverlay1Context = useFullScreenOverlayContext()
    const dialogOverlay1 = useOverlay({
        kind: 'dialog',
        isOpen: !!request && request.targetElement.isConnected,
        onClose: logic.close,
        shouldClose: () => (() => true)(),
        closeOnFocusOut: false,
        restoreFocus: true,
        disableOverlayRegistration: false,
        portalContainer: dialogOverlay1Context.shadowRoot,
        documentSurface: 'injected',
        zIndex: LINKEDIN_TAG_PICKER_OVERLAY_Z_INDEX,
    })
    if (!request || !request.targetElement.isConnected) {
        return null
    }

    return (
        <OverlayDialog
            binding={dialogOverlay1}
            aria-label="Add tags to LinkedIn post"
            initialFocus
        >
            <div className="w-105 max-w-full h-160 max-h-full flex flex-col">
                <TagPicker
                    key={request.requestKey}
                    noPopout
                    fullscreen
                    fullscreenTitle="Add tags"
                    fullscreenHeaderMode="rightClose"
                    autoFocusSearch
                    displayContext="searchFilters"
                    hideFolders
                    selectCreatedTags
                    showListModeToggle
                    searchPlaceholder="Search tags"
                    selectedTagIds={savingTagId ? [savingTagId] : []}
                    onSelect={logic.selectTag}
                    onEscape={logic.close}
                />
            </div>
        </OverlayDialog>
    )
}

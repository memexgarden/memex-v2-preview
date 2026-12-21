import {
    Menu,
    MenuPopup,
    MenuItem,
    MenuShortcut,
} from '@/features/core/ui/components/responsive-menu'
import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import { useLogic } from '@/features/core/logic/use-logic'
import { formatSecondsToHHMMSS } from '@app/common/utils/format-time'
import { useUIContext } from '@/ui-scripts/context-provider'
import { VideoActionMenuLogic } from './logic'
import { AudioLinesIcon, ClockIcon, ScrollTextIcon } from '@/features/icons'

const VIDEO_ACTION_MENU_Z_INDEX = 2147483647

export const VideoActionMenu = () => {
    const { events, shadowRoot } = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: VideoActionMenuLogic,
        deps: { events },
    })
    const { request } = state

    const overlay = useResponsiveOverlay({
        kind: 'menu',
        isOpen: request != null && request.targetElement.isConnected,
        targetRef: request?.targetElement,
        onClose: logic.close,
        placement: request?.placement,
        portalContainer: shadowRoot,
        zIndex: VIDEO_ACTION_MENU_Z_INDEX,
    })
    if (!request || !request.targetElement.isConnected) {
        return null
    }

    return (
        <Menu {...overlay.rootProps} modal={false}>
            <MenuPopup
                anchor={request.targetElement}
                {...overlay.positionProps}
                portalProps={overlay.portalProps}
                {...overlay.popupProps}
                {...overlay.focusProps}
                {...overlay.menuPopupProps}
                aria-label="Video actions"
                className="w-max"
            >
                <MenuItem onClick={(event) => logic.ask(request, event)}>
                    <ScrollTextIcon className="shrink-0" />
                    Summarize
                </MenuItem>
                <MenuItem
                    disabled={request.startTime == null}
                    onClick={() => logic.addTimestampNote(request)}
                >
                    <ClockIcon className="shrink-0" />
                    Add note
                    {request.startTime != null && (
                        <MenuShortcut>
                            {formatSecondsToHHMMSS(request.startTime)}
                        </MenuShortcut>
                    )}
                </MenuItem>
                {request.canShowTranscript && (
                    <MenuItem onClick={() => logic.showTranscript(request)}>
                        <AudioLinesIcon className="shrink-0" />
                        Transcript
                    </MenuItem>
                )}
            </MenuPopup>
        </Menu>
    )
}

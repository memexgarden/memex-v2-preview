import { DrawerMenu } from '@/features/core/ui/coss/drawer'
import { MobileBottomSheetPortal } from '@/features/mobile-bottom-sheet'
import { MobileSheetButton } from '@/features/mobile-bottom-sheet/ui/sheet-button'
import { ResultCardMobileActionSheetOverlay as SearchMobileActionSheetOverlay } from '@/features/search/ui/result-cards/mobile-action-sheet-overlay'
import type {
    MobileActionSheetPortalProps,
    ResultCardMobileActionSheetOverlayProps,
} from '@/features/search/ui/result-cards/overlay-types/types'

const MobileActionSheetPortal = (props: MobileActionSheetPortalProps) => (
    <MobileBottomSheetPortal
        portalContainer={props.portalContainer}
        style={props.style}
        contentVariant="actions"
        bodyPadding="default"
        panelTestId="mobile-action-sheet-panel"
        panelInteractiveDataAttribute="true"
        onClose={props.onClose}
    >
        <DrawerMenu>{props.children}</DrawerMenu>
    </MobileBottomSheetPortal>
)

export const ResultCardMobileActionSheetOverlay = (
    props: ResultCardMobileActionSheetOverlayProps,
) => (
    <SearchMobileActionSheetOverlay
        {...props}
        MobileActionSheetPortal={MobileActionSheetPortal}
        MobileSheetButton={MobileSheetButton}
    />
)

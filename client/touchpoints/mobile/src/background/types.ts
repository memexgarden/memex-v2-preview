import type { AuthBackgroundRemoteInterface } from '~/features/auth/background'
import type { GlobalUIBackgroundRemoteInterface } from '~/features/global-ui-state/background'
import type { MobileContentScriptBackgroundRemoteInterface } from '~/features/mobile-content-script-cache/background'
import type { WelcomeBackgroundRemoteInterface } from '~/features/welcome/background'
import type { SavedPageBackgroundRemoteInterface } from '~/features/welcome/background/saved-page'
import type { LinkSaveQueueRemoteInterface } from '~/features/welcome/background/save-queue'
import type { MobileInstanceBackgroundRemoteInterface } from '~/features/welcome/background/mobile-instance'

export interface Background {
    linkSaveQueue: LinkSaveQueueRemoteInterface
    savedPage: SavedPageBackgroundRemoteInterface
    auth: AuthBackgroundRemoteInterface
    globalUI: GlobalUIBackgroundRemoteInterface
    mobileContentScriptCache: MobileContentScriptBackgroundRemoteInterface
    welcome: WelcomeBackgroundRemoteInterface
    /** Absent where setup runs without an instance selection (test setups). */
    mobileInstance?: MobileInstanceBackgroundRemoteInterface
}

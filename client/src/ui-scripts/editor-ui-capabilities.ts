import { MemexEditorContext } from '@/features/editor/ui/contexts'
import { lazySurface } from '@/features/global-ui-state/ui/full-screen-overlay/lazy-surface'
import {
    getBrowserDeviceInfoSnapshot,
    getDefaultBrowserDeviceInfo,
    subscribeToBrowserDeviceInfo,
} from '@/features/ui-environment/device-info'
import { resolveSelectorHighlightColorValue } from '@/features/annotation-colors/highlight-colors'
import type { ExtUICapabilities } from './ui-capabilities'

const TagPicker = lazySurface(() =>
    import('@/features/tag-picker/ui').then((module) => module.TagPicker),
)

export const editorUICapabilities: ExtUICapabilities['editor'] = {
    MemexEditorContext,
    TagPicker,
    browserDeviceInfo: {
        subscribe: subscribeToBrowserDeviceInfo,
        getSnapshot: getBrowserDeviceInfoSnapshot,
        getServerSnapshot: getDefaultBrowserDeviceInfo,
    },
    resolveSelectorHighlightColorValue,
}

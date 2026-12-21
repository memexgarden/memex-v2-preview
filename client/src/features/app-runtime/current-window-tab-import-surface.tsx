import { ResolvedImage } from '@/features/image-support/ui/resolved-image'
import { CurrentWindowTabImportOverlay } from '@/features/in-page-ui/ui/full-screen-overlay/current-window-tab-import'
import { TagPicker } from '@/features/tag-picker/ui'

export function CurrentWindowTabImportSurface() {
    return (
        <CurrentWindowTabImportOverlay
            ResolvedImage={ResolvedImage}
            TagPicker={TagPicker}
        />
    )
}

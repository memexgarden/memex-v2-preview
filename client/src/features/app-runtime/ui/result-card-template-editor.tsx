import { buildObsidianResultCardTransferData } from '@/features/obsidian/result-card-format'
import { ResultTemplateEditor } from '@/features/obsidian/ui/result-template-editor'
import { ResultCardTemplateEditorOverlay as SearchTemplateEditorOverlay } from '@/features/search/ui/result-cards/template-editor-overlay'
import type { ResultCardTemplateEditorOverlayProps } from '@/features/search/ui/result-cards/overlay-types/types'

export const ResultCardTemplateEditorOverlay = (
    props: ResultCardTemplateEditorOverlayProps,
) => (
    <SearchTemplateEditorOverlay
        {...props}
        buildObsidianResultCardTransferData={
            buildObsidianResultCardTransferData
        }
        ResultTemplateEditor={ResultTemplateEditor}
    />
)

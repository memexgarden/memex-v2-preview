import type {
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type {
    ResultTemplateContentType,
    ResultTemplateSettings,
} from '@app/common/features/result-templates/types'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import type { ComponentType } from 'react'
import type {
    BuildObsidianResultCardTransferData,
    ResultTemplateEditorProps,
} from '@/features/obsidian/types'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { SearchResultEntity } from '../search-container/logic'
import { ResultCardTemplateEditorDialog } from './action-menu-overlays'

export interface ResultCardTemplateEditorOverlayProps {
    shadowRoot: ShadowRoot | undefined
    entity: SearchResultEntity
    userId: string | undefined
    tagEntitiesById: Record<string, TagEntity>
    contentEntitiesById: Record<string, ContentEntity>
    referencesByContentEntityId: ExtUIContextType['globalState']['referencesByContentEntityId']
    resultTemplateSettings: ResultTemplateSettings
    runtimeConfig: ImageUrlRuntimeConfig | undefined
    initialContentType: ResultTemplateContentType
    showEmbedOption: boolean
    onSave: (templates: ResultTemplateSettings) => Promise<void>
    onClose: () => void
}

/**
 * Dialog and template editor for customizing result-card copy templates.
 * Loaded lazily only when the user opens the template editor from the card menu.
 */
export function ResultCardTemplateEditorOverlay({
    shadowRoot,
    entity,
    userId,
    tagEntitiesById,
    contentEntitiesById,
    referencesByContentEntityId,
    resultTemplateSettings,
    runtimeConfig,
    initialContentType,
    showEmbedOption,
    onSave,
    onClose,
    buildObsidianResultCardTransferData,
    ResultTemplateEditor,
}: ResultCardTemplateEditorOverlayProps & {
    buildObsidianResultCardTransferData: BuildObsidianResultCardTransferData
    ResultTemplateEditor: ComponentType<ResultTemplateEditorProps>
}) {
    const transferData = buildObsidianResultCardTransferData(
        {
            entity,
            userId,
            tagEntitiesById,
            contentEntitiesById,
            referencesByContentEntityId,
            resultTemplateSettings,
        },
        runtimeConfig,
    )
    return (
        <ResultCardTemplateEditorDialog
            shadowRoot={shadowRoot}
            onClose={onClose}
        >
            <ResultTemplateEditor
                initialContentType={initialContentType}
                currentContentTypeMetadata={transferData.templateMetadata}
                settings={resultTemplateSettings}
                showEmbedOption={showEmbedOption}
                onSave={onSave}
                onClose={onClose}
            />
        </ResultCardTemplateEditorDialog>
    )
}

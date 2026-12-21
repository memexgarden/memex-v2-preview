// Shared editor typography and chat geometry are ported from T3 Code 7ddc81d6,
// apps/web/src/index.css and ComposerPromptEditorTiptap.tsx; the parent owns its shell.
// Copyright (c) 2026 T3 Tools Inc., MIT; see ../agent-chat/ui/t3code.LICENSE.
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    editorDocumentClasses,
    EDITOR_RICH_TEXT_CLASS_NAMES,
} from './t3-composer-presentation'

/**
 * The classes of the element around a Memex editor's document. The live
 * editor and static content (`ui/static-content.tsx`) share them, so a document
 * looks the same in both.
 */
export const getMemexEditorWrapperClassName = ({
    context,
    editable,
    editorState,
    type,
    isInitialDisplayReady,
}: {
    context?: 'notes' | 'agent-chat'
    editable: boolean
    editorState?: 'default' | 'search'
    type?: 'user' | 'assistant'
    isInitialDisplayReady: boolean
}): string =>
    cn(
        editorDocumentClasses.selection,
        [
            'box-border w-full min-w-0 h-auto cursor-text',
            editorDocumentClasses.document,
        ],
        'font-(family-name:--font-composer,var(--font-sans)) text-(length:--font-size-prompt,var(--text-base)) max-sm:pointer-coarse:text-(length:--font-size-prompt-touch,1rem)',
        EDITOR_RICH_TEXT_CLASS_NAMES,
        context === 'agent-chat'
            ? ['relative grid grid-cols-1', editorDocumentClasses.chat]
            : ['visible min-h-10 flex flex-col', editorDocumentClasses.notes],
        context === 'agent-chat' &&
            (editable
                ? editorDocumentClasses.editableChat
                : editorDocumentClasses.readOnlyChat),
        [editorDocumentClasses.nodeViews, 'text-foreground caret-foreground'],
        editorDocumentClasses.reducedMotion,
        editorDocumentClasses.tables,
        editorDocumentClasses.gapCursor,
        (editorState ?? 'default') === 'search' && editorDocumentClasses.search,
        (type ?? 'user') === 'assistant' && 'bg-transparent border-0',
        !isInitialDisplayReady && 'opacity-0 pointer-events-none',
        'memex-editor-wrapper',
    )

// Ported from T3 Code 7ddc81d6, ComposerPromptEditorTiptap.tsx
// ComposerChipSelectionExtension/chipSelectionDecorations.
// Copyright (c) 2026 T3 Tools Inc., MIT; see ../../agent-chat/ui/t3code.LICENSE.
import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import {
    deleteInlineChip,
    handleComposerNavigation,
    isComposerComposing,
    isInlineChip,
} from '../t3-composer-keyboard'
import { markAsCompositionReplace } from '../t3-composer-undo-grouping'

export { INLINE_CHIP_NODE_NAMES } from '../t3-composer-keyboard'

export const INLINE_CHIP_RANGE_SELECTED_CLASS = 'memex-chip-range-selected'

const inlineChipSelectionPluginKey = new PluginKey<DecorationSet>(
    'memexInlineChipSelection',
)

function chipRangeSelectionDecorations({
    doc,
    selection,
}: EditorState): DecorationSet {
    if (selection.empty) {
        return DecorationSet.empty
    }
    const decorations: Decoration[] = []
    doc.nodesBetween(selection.from, selection.to, (node, pos) => {
        if (!isInlineChip(node)) return true
        decorations.push(
            Decoration.node(pos, pos + node.nodeSize, {
                class: INLINE_CHIP_RANGE_SELECTED_CLASS,
            }),
        )
        return false
    })
    return DecorationSet.create(doc, decorations)
}

export const InlineChipKeysExtension = Extension.create({
    name: 'memexInlineChipKeys',
    priority: 1000,
    addProseMirrorPlugins() {
        return [
            new Plugin<DecorationSet>({
                key: inlineChipSelectionPluginKey,
                state: {
                    init: (_, state) => chipRangeSelectionDecorations(state),
                    apply: (tr, old, _, state) =>
                        tr.docChanged || tr.selectionSet
                            ? chipRangeSelectionDecorations(state)
                            : old,
                },
                props: {
                    decorations: (state) =>
                        inlineChipSelectionPluginKey.getState(state),
                    handleKeyDown: (view, event) => {
                        if (isComposerComposing(view, event)) return false
                        if (
                            handleComposerNavigation(view, event) ||
                            deleteInlineChip(view, event)
                        ) {
                            event.preventDefault()
                            event.stopPropagation()
                            return true
                        }
                        return false
                    },
                    handleDOMEvents: {
                        compositionstart: (view) => {
                            const decorations =
                                inlineChipSelectionPluginKey.getState(
                                    view.state,
                                )
                            if (decorations?.find().length) {
                                view.dispatch(
                                    markAsCompositionReplace(
                                        view.state.tr.deleteSelection(),
                                    ),
                                )
                            }
                            return false
                        },
                    },
                },
            }),
        ]
    },
})

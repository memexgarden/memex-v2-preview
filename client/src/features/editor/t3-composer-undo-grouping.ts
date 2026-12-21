// Ported from T3 Code 7ddc81d6, apps/web/src/composer-undo-grouping.ts.
// Copyright (c) 2026 T3 Tools Inc., MIT; see ../agent-chat/ui/t3code.LICENSE.
// The ProseMirror filter adapts T3's pre-dispatch middleware to Memex's Tiptap version.
import { Extension } from '@tiptap/core'
import { closeHistory, isHistoryTransaction } from '@tiptap/pm/history'
import { ReplaceStep } from '@tiptap/pm/transform'
import { Plugin, PluginKey, type Transaction } from 'prosemirror-state'

export const COMPOSER_UNDO_GROUP_DELAY = 1000

export type ComposerChangeKind = 'insert' | 'delete' | 'other'

const CLIPBOARD_EDIT_META = 'composerClipboardEdit'
const COMPOSITION_REPLACE_META = 'composerCompositionReplace'

export function markAsClipboardEdit(
    transaction: Transaction,
    event: 'paste' | 'cut',
): Transaction {
    return transaction.setMeta(CLIPBOARD_EDIT_META, event)
}

export function markAsCompositionReplace(
    transaction: Transaction,
): Transaction {
    return closeHistory(transaction).setMeta(COMPOSITION_REPLACE_META, true)
}

function changeKindOf(transaction: Transaction): ComposerChangeKind | null {
    if (!transaction.docChanged) return null
    const uiEvent = transaction.getMeta('uiEvent')
    if (uiEvent === 'paste' || uiEvent === 'drop' || uiEvent === 'cut') {
        return 'other'
    }
    if (transaction.getMeta(CLIPBOARD_EDIT_META) != null) return 'other'
    if (
        transaction.getMeta('composition') != null ||
        transaction.getMeta(COMPOSITION_REPLACE_META)
    ) {
        return 'insert'
    }
    let kind: ComposerChangeKind | null = null
    for (const step of transaction.steps) {
        if (!(step instanceof ReplaceStep)) return 'other'
        const inserts = step.slice.size > 0
        const deletes = step.to > step.from
        const stepKind =
            inserts && !deletes
                ? 'insert'
                : deletes && !inserts
                  ? 'delete'
                  : 'other'
        if (kind !== null && kind !== stepKind) return 'other'
        kind = stepKind
    }
    return kind
}

export function groupUndoByChangeKind(
    transaction: Transaction,
    previous: ComposerChangeKind | null,
): ComposerChangeKind | null {
    if (isHistoryTransaction(transaction)) return 'other'
    const kind = changeKindOf(transaction)
    if (kind === null) return previous
    if (previous !== null && (kind !== previous || kind === 'other')) {
        closeHistory(transaction)
    }
    return kind
}

const undoGroupingPluginKey = new PluginKey<ComposerChangeKind | null>(
    'memexComposerUndoGrouping',
)

export const ComposerUndoGroupingExtension = Extension.create({
    name: 'memexComposerUndoGrouping',
    addProseMirrorPlugins() {
        return [
            new Plugin<ComposerChangeKind | null>({
                key: undoGroupingPluginKey,
                state: {
                    init: () => null,
                    apply: (transaction, previous) =>
                        transaction.getMeta(undoGroupingPluginKey) ?? previous,
                },
                filterTransaction: (transaction, state) => {
                    transaction.setMeta(
                        undoGroupingPluginKey,
                        groupUndoByChangeKind(
                            transaction,
                            undoGroupingPluginKey.getState(state) ?? null,
                        ),
                    )
                    return true
                },
            }),
        ]
    },
})

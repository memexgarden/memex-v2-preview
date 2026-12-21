// Ported from T3 Code 7ddc81d6, apps/web/src/components/composerAttachmentInsertion.ts.
// Copyright (c) 2026 T3 Tools Inc., MIT; see ../agent-chat/ui/t3code.LICENSE.
// Memex inserts its reference JSON directly instead of T3's serialized context tokens.
import type { Editor, JSONContent } from '@tiptap/core'
import type { Transaction } from 'prosemirror-state'
import { inlineChipInsertion } from './t3-composer-content'
import { markAsClipboardEdit } from './t3-composer-undo-grouping'

const INSERTION_ORDER_META = 'memexComposerAttachmentInsertionOrder'
let nextInsertionOrder = 0

export function captureComposerAttachmentInsertion(
    editor: Editor,
    range: { from: number; to: number } = editor.state.selection,
) {
    const order = nextInsertionOrder++
    let { from, to } = range
    let lost = false
    const track = ({
        transaction,
        appendedTransactions = [],
    }: {
        transaction: Transaction
        appendedTransactions?: readonly Transaction[]
    }) => {
        for (const current of [transaction, ...appendedTransactions]) {
            const insertion:
                | { order: number; from: number; end: number }
                | undefined = current.getMeta(INSERTION_ORDER_META)
            const followsEarlier =
                insertion !== undefined && insertion.order < order
            const start = current.mapping.mapResult(
                from,
                followsEarlier ? 1 : -1,
            )
            const end = current.mapping.mapResult(to, followsEarlier ? 1 : -1)
            if (followsEarlier && from === to && from === insertion.from) {
                from = to = insertion.end
                continue
            }
            lost ||= start.deletedAcross || end.deletedAcross
            from = start.pos
            to = start.deletedAfter || end.deletedBefore ? from : end.pos
        }
    }
    editor.on('transaction', track)
    const dispose = () => {
        editor.off('transaction', track)
    }
    return {
        insert: (references: JSONContent[]): boolean => {
            dispose()
            if (lost || editor.isDestroyed || references.length === 0) {
                return false
            }
            const nodeType = editor.schema.nodes['memex-inline-reference']
            if (
                !nodeType ||
                editor.state.doc
                    .resolve(from)
                    .parent.type.contentMatch.matchType(nodeType) === null
            ) {
                return false
            }
            const insertion = inlineChipInsertion(
                editor.state.doc,
                { from, to },
                references,
            )
            const transaction = editor.state.tr.replaceWith(
                insertion.range.from,
                insertion.range.to,
                insertion.content.map((node) =>
                    editor.schema.nodeFromJSON(node),
                ),
            )
            editor.view.dispatch(
                markAsClipboardEdit(transaction, 'paste').setMeta(
                    INSERTION_ORDER_META,
                    {
                        order,
                        from,
                        end: transaction.mapping.map(insertion.range.to, 1),
                    },
                ),
            )
            return true
        },
        dispose,
    }
}

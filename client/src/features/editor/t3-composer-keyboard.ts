// Ported from T3 Code 7ddc81d6, ComposerPromptEditorTiptap.tsx handleKeyDown
// and composer-rich-text-doc.ts styledEdge/stepCaretAcrossStyledEdge,
// composer-code-block.ts, lib/softwareKeyboard.ts.
// Copyright (c) 2026 T3 Tools Inc., MIT; see ../agent-chat/ui/t3code.LICENSE.
// Memex retains its node names and DOM direction instead of T3's Markdown document map.
import { Mark, type Node as ProseMirrorNode } from 'prosemirror-model'
import {
    NodeSelection,
    TextSelection,
    type EditorState,
    type Transaction,
} from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { exitCode } from '@tiptap/pm/commands'

type ComposerKeyboardWindow = Pick<Window, 'innerHeight' | 'visualViewport'> & {
    readonly navigator: Navigator & {
        readonly virtualKeyboard?: {
            readonly boundingRect: Pick<DOMRectReadOnly, 'height'>
            readonly overlaysContent: boolean
        }
    }
}

export function observeComposerSoftwareKeyboard(
    ownerWindow: ComposerKeyboardWindow | undefined,
) {
    const viewport = ownerWindow?.visualViewport
    const keyboard = ownerWindow?.navigator.virtualKeyboard
    const readViewport = () =>
        viewport
            ? {
                  width: Math.round(viewport.width),
                  height: Math.round(viewport.height),
                  scale: viewport.scale,
              }
            : undefined
    let previous = readViewport()
    let viewportOpen =
        ownerWindow != null && previous != null
            ? ownerWindow.innerHeight - previous.height * previous.scale > 150
            : false
    const onViewportResize = () => {
        const current = readViewport()
        if (!current || !ownerWindow) return
        const scaledHeightDifference = previous
            ? (previous.height - current.height) * current.scale
            : 0
        if (
            Math.abs(
                current.height - ownerWindow.innerHeight / current.scale,
            ) <= 1
        ) {
            viewportOpen = false
        } else if (
            !viewportOpen &&
            previous?.width === current.width &&
            scaledHeightDifference > 150
        ) {
            viewportOpen = true
        }
        previous = current
    }
    viewport?.addEventListener('resize', onViewportResize)
    return {
        isOpen: () =>
            keyboard &&
            (keyboard.overlaysContent || keyboard.boundingRect.height > 0)
                ? keyboard.boundingRect.height > 0
                : viewportOpen,
        dispose: () =>
            viewport?.removeEventListener('resize', onViewportResize),
    }
}

export const INLINE_CHIP_NODE_NAMES: ReadonlySet<string> = new Set([
    'memex-inline-reference',
    'memex-inline-user',
])

export function isInlineChip(
    node: ProseMirrorNode | null | undefined,
): node is ProseMirrorNode {
    return node != null && INLINE_CHIP_NODE_NAMES.has(node.type.name)
}

export function isComposerComposing(
    view: EditorView,
    event: KeyboardEvent,
): boolean {
    return view.composing || event.isComposing || event.keyCode === 229
}

export function convertComposerCodeFenceOnEnter(view: EditorView): boolean {
    const { $from, empty } = view.state.selection
    if (
        !empty ||
        $from.parent.type.name !== 'paragraph' ||
        $from.depth !== 1 ||
        $from.parentOffset !== $from.parent.content.size
    ) {
        return false
    }
    const opening = /^(`{3,}|~{3,})([^\n]*)$/.exec($from.parent.textContent)
    const codeBlock = view.state.schema.nodes.codeBlock
    if (!opening || !codeBlock) return false
    const [, fence, language] = opening
    if (fence.startsWith('`') && language.includes('`')) return false
    const blockStart = $from.before()
    const transaction = view.state.tr.replaceWith(
        blockStart,
        blockStart + $from.parent.nodeSize,
        codeBlock.create({ language: language.trim() }),
    )
    transaction.setSelection(
        TextSelection.create(transaction.doc, blockStart + 1),
    )
    view.dispatch(transaction.scrollIntoView())
    return true
}

export function insertComposerIndentedCodeNewline(view: EditorView): boolean {
    const { $from, $to, from, to } = view.state.selection
    if ($from.parent.type.spec.code !== true || !$from.sameParent($to)) {
        return false
    }
    const beforeCursor = $from.parent.textContent.slice(0, $from.parentOffset)
    const currentLine = beforeCursor.slice(beforeCursor.lastIndexOf('\n') + 1)
    const indentation = /^[ \t]*/.exec(currentLine)?.[0] ?? ''
    if (!indentation) return false
    const transaction = view.state.tr.insertText(`\n${indentation}`, from, to)
    transaction.setSelection(
        TextSelection.create(transaction.doc, from + indentation.length + 1),
    )
    view.dispatch(transaction.scrollIntoView())
    return true
}

export function exitComposerCodeBlockOnTrailingBlankLines(
    view: EditorView,
): boolean {
    const { $from, empty } = view.state.selection
    if (
        !empty ||
        $from.parent.type.spec.code !== true ||
        $from.parentOffset !== $from.parent.content.size
    ) {
        return false
    }
    const trailing = /\n[ \t]*\n[ \t]*$/.exec($from.parent.textContent)
    if (!trailing) return false
    view.dispatch(
        view.state.tr.delete($from.pos - trailing[0].length, $from.pos),
    )
    return exitCode(view.state, (transaction) =>
        view.dispatch(transaction.scrollIntoView()),
    )
}

function styledEdge(state: EditorState) {
    const { selection } = state
    if (!selection.empty) return null
    const { $from } = selection
    if (!$from.parent.inlineContent) return null
    const before = $from.nodeBefore?.marks ?? Mark.none
    const after = $from.nodeAfter?.marks ?? Mark.none
    if (Mark.sameSet(before, after)) return null
    return {
        before,
        after,
        current: state.storedMarks ?? $from.marks(),
    }
}

export function stepCaretAcrossStyledEdge(
    state: EditorState,
    direction: -1 | 1,
): Transaction | null {
    const edge = styledEdge(state)
    if (!edge) return null
    if (
        !Mark.sameSet(edge.current, edge.before) &&
        !Mark.sameSet(edge.current, edge.after)
    ) {
        return null
    }
    const target = direction === -1 ? edge.before : edge.after
    if (Mark.sameSet(edge.current, target)) return null
    return state.tr.setStoredMarks(target)
}

export function handleComposerNavigation(
    view: EditorView,
    event: KeyboardEvent,
): boolean {
    if (
        ![
            'ArrowLeft',
            'ArrowRight',
            'ArrowUp',
            'ArrowDown',
            'Home',
            'End',
        ].includes(event.key)
    ) {
        return false
    }
    const { selection } = view.state
    const caretNode = view.domAtPos(selection.head).node
    const caretElement =
        caretNode.nodeType === 1 ? caretNode : caretNode.parentElement
    const ownerWindow = view.dom.ownerDocument.defaultView
    const direction =
        caretElement instanceof Element
            ? ownerWindow?.getComputedStyle(caretElement).direction
            : undefined
    const backArrow = direction === 'rtl' ? 'ArrowRight' : 'ArrowLeft'
    const boundary = event.metaKey
        ? event.key === 'ArrowLeft' || event.key === 'ArrowRight'
            ? 'lineboundary'
            : event.key === 'ArrowUp' || event.key === 'ArrowDown'
              ? 'documentboundary'
              : null
        : event.key === 'Home' || event.key === 'End'
          ? 'lineboundary'
          : null

    if (
        /Mac|iPhone|iPad|iPod/.test(ownerWindow?.navigator.platform ?? '') &&
        boundary &&
        !event.altKey &&
        !event.ctrlKey
    ) {
        const root = view.root
        const nativeSelection =
            'getSelection' in root && typeof root.getSelection === 'function'
                ? root.getSelection()
                : view.dom.ownerDocument.getSelection()
        if (
            nativeSelection?.anchorNode &&
            view.dom.contains(nativeSelection.anchorNode) &&
            typeof nativeSelection.modify === 'function'
        ) {
            const backward =
                event.key === 'Home' ||
                event.key === 'ArrowUp' ||
                event.key === backArrow
            nativeSelection.modify(
                event.shiftKey ? 'extend' : 'move',
                backward ? 'backward' : 'forward',
                boundary,
            )
            if (nativeSelection.anchorNode && nativeSelection.focusNode) {
                const transaction = view.state.tr.setSelection(
                    TextSelection.create(
                        view.state.doc,
                        view.posAtDOM(
                            nativeSelection.anchorNode,
                            nativeSelection.anchorOffset,
                        ),
                        view.posAtDOM(
                            nativeSelection.focusNode,
                            nativeSelection.focusOffset,
                        ),
                    ),
                )
                if (transaction.selection.empty) {
                    const { $head } = transaction.selection
                    transaction.setStoredMarks(
                        (backward ? $head.nodeBefore : $head.nodeAfter)
                            ?.marks ?? [],
                    )
                }
                view.dispatch(transaction.scrollIntoView())
            }
            return true
        }
    }

    if (
        !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(
            event.key,
        ) ||
        event.shiftKey ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey
    ) {
        return false
    }
    const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight'
    const stepDirection =
        event.key === 'ArrowUp' || event.key === backArrow ? -1 : 1
    if (selection instanceof NodeSelection && isInlineChip(selection.node)) {
        if (!horizontal) return false
        view.dispatch(
            view.state.tr
                .setSelection(
                    TextSelection.create(
                        view.state.doc,
                        stepDirection === -1 ? selection.from : selection.to,
                    ),
                )
                .scrollIntoView(),
        )
        return true
    }
    if (!selection.empty) return false
    const { $from } = selection
    const atDocumentEdge =
        $from.pos ===
        (stepDirection === -1
            ? TextSelection.atStart(view.state.doc).from
            : TextSelection.atEnd(view.state.doc).to)
    const step =
        horizontal || atDocumentEdge
            ? stepCaretAcrossStyledEdge(view.state, stepDirection)
            : null
    if (step) {
        view.dispatch(step)
        return true
    }
    const adjacent = stepDirection === -1 ? $from.nodeBefore : $from.nodeAfter
    if (!horizontal || !isInlineChip(adjacent)) return false
    view.dispatch(
        view.state.tr
            .setSelection(
                TextSelection.create(
                    view.state.doc,
                    $from.pos + stepDirection * adjacent.nodeSize,
                ),
            )
            .scrollIntoView(),
    )
    return true
}

export function deleteInlineChip(
    view: EditorView,
    event: KeyboardEvent,
): boolean {
    if (
        !view.editable ||
        (event.key !== 'Backspace' && event.key !== 'Delete') ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey
    ) {
        return false
    }
    const { selection } = view.state
    if (selection instanceof NodeSelection && isInlineChip(selection.node)) {
        view.dispatch(view.state.tr.deleteSelection().scrollIntoView())
        return true
    }
    if (!selection.empty) return false
    const { $from } = selection
    const backward = event.key === 'Backspace'
    const adjacent = backward ? $from.nodeBefore : $from.nodeAfter
    if (!isInlineChip(adjacent)) return false
    const from = backward ? $from.pos - adjacent.nodeSize : $from.pos
    view.dispatch(
        view.state.tr.delete(from, from + adjacent.nodeSize).scrollIntoView(),
    )
    return true
}

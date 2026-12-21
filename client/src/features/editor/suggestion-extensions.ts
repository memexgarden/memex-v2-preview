import { Extension } from '@tiptap/core'
import { Suggestion } from '@tiptap/suggestion'
import type { ExtUIEvent } from '@/ui-scripts/types'
import { PluginKey } from 'prosemirror-state'

export const mentionSuggestionPluginKey = new PluginKey('mentionSuggestion')

export const tagPickerSuggestionPluginKey = new PluginKey('tagPickerSuggestion')

export function createMentionSuggestionExtension(
    events: { emitDetached: (event: ExtUIEvent) => void } | null,
    editorInstanceId: string,
    allowAfterNonSpace = false,
) {
    if (!events) return Extension.create({ name: 'mentionSuggestion' })
    return Extension.create({
        name: 'mentionSuggestion',
        addProseMirrorPlugins() {
            return [
                Suggestion({
                    editor: this.editor,
                    pluginKey: mentionSuggestionPluginKey,
                    char: '@',
                    allowedPrefixes: allowAfterNonSpace ? null : [' '],
                    items: () => [],
                    render: () => ({
                        // oxlint-disable-next-line typescript/no-explicit-any
                        onStart: (props: any) =>
                            emitMentionStart(events, editorInstanceId, props),
                        // oxlint-disable-next-line typescript/no-explicit-any
                        onUpdate: (props: any) =>
                            emitMentionStart(events, editorInstanceId, props),
                        // oxlint-disable-next-line typescript/no-explicit-any
                        onKeyDown: (_props: any) => false,
                        onExit: () =>
                            events.emitDetached({
                                type: 'mentionClose',
                                editorInstanceId,
                            }),
                    }),
                }),
            ]
        },
    })
}

function emitMentionStart(
    events: { emitDetached: (event: ExtUIEvent) => void },
    editorInstanceId: string,
    // oxlint-disable-next-line typescript/no-explicit-any
    props: any,
) {
    const rect = props.clientRect?.()
    if (!rect) return
    events.emitDetached({
        type: 'mentionStart',
        editorInstanceId,
        query: props.query || '',
        ...(props.range != null
            ? { range: { from: props.range.from, to: props.range.to } }
            : {}),
        position: { x: rect.left, y: rect.bottom },
    })
}

export function createTagPickerSuggestionExtension(
    events: { emitDetached: (event: ExtUIEvent) => void } | null,
    editorInstanceId: string,
) {
    if (!events) return Extension.create({ name: 'tagPickerSuggestion' })
    return Extension.create({
        name: 'tagPickerSuggestion',
        addProseMirrorPlugins() {
            return [
                Suggestion({
                    editor: this.editor,
                    pluginKey: tagPickerSuggestionPluginKey,
                    char: '#',
                    items: () => [],
                    render: () => ({
                        // oxlint-disable-next-line typescript/no-explicit-any
                        onStart: (props: any) =>
                            emitTagPickerStart(events, editorInstanceId, props),
                        // oxlint-disable-next-line typescript/no-explicit-any
                        onUpdate: (props: any) =>
                            emitTagPickerStart(events, editorInstanceId, props),
                        // oxlint-disable-next-line typescript/no-explicit-any
                        onKeyDown: (_props: any) => false,
                        onExit: () =>
                            events.emitDetached({
                                type: 'tagPickerClose',
                                editorInstanceId,
                            }),
                    }),
                }),
            ]
        },
    })
}

function emitTagPickerStart(
    events: { emitDetached: (event: ExtUIEvent) => void },
    editorInstanceId: string,
    // oxlint-disable-next-line typescript/no-explicit-any
    props: any,
) {
    const rect = props.clientRect?.()
    if (!rect) return
    events.emitDetached({
        type: 'tagPickerStart',
        editorInstanceId,
        query: props.query || '',
        position: { x: rect.left, y: rect.bottom },
    })
}

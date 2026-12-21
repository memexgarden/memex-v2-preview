import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'

type VoiceProcessingPlaceholderAction =
    | {
          type: 'add'
          id: string
          label: string
          position: number
          replacementRange?: { from: number; to: number }
      }
    | {
          type: 'remove'
          id: string
      }

type VoiceProcessingPlaceholderDecorationSpec = {
    voiceProcessingPlaceholderId: string
}

type VoiceProcessingPlaceholderState = {
    decorations: DecorationSet
    replacementRanges: Map<string, { from: number; to: number }>
}

const voiceProcessingPlaceholderPluginKey =
    new PluginKey<VoiceProcessingPlaceholderState>('voiceProcessingPlaceholder')

const findPlaceholderDecorations = (
    decorations: DecorationSet,
    id: string,
): Decoration[] =>
    decorations.find(
        undefined,
        undefined,
        (spec: VoiceProcessingPlaceholderDecorationSpec) =>
            spec.voiceProcessingPlaceholderId === id,
    )

const createPlaceholderDecoration = (params: {
    id: string
    label: string
    position: number
}): Decoration =>
    Decoration.widget(
        params.position,
        () => {
            const pill = document.createElement('span')
            pill.className = 'memex-voice-processing-placeholder'
            pill.contentEditable = 'false'
            pill.dataset.voiceProcessingPlaceholderId = params.id
            pill.setAttribute('role', 'status')
            pill.setAttribute('aria-live', 'polite')
            pill.textContent = params.label
            return pill
        },
        {
            key: params.id,
            side: 1,
            voiceProcessingPlaceholderId: params.id,
        },
    )

export const VoiceProcessingPlaceholderExtension = Extension.create({
    name: 'voiceProcessingPlaceholder',

    addProseMirrorPlugins() {
        return [
            new Plugin<VoiceProcessingPlaceholderState>({
                key: voiceProcessingPlaceholderPluginKey,
                state: {
                    init: () => ({
                        decorations: DecorationSet.empty,
                        replacementRanges: new Map(),
                    }),
                    apply: (transaction, pluginState) => {
                        let nextDecorations = pluginState.decorations.map(
                            transaction.mapping,
                            transaction.doc,
                        )
                        const replacementRanges = new Map<
                            string,
                            { from: number; to: number }
                        >()
                        for (const [
                            id,
                            range,
                        ] of pluginState.replacementRanges) {
                            if (transaction.before.eq(transaction.doc)) {
                                replacementRanges.set(id, range)
                                continue
                            }

                            const mappedRange = {
                                from: transaction.mapping.map(range.from, 1),
                                to: transaction.mapping.map(range.to, -1),
                            }
                            if (mappedRange.from <= mappedRange.to) {
                                replacementRanges.set(id, mappedRange)
                            }
                        }
                        const action = transaction.getMeta(
                            voiceProcessingPlaceholderPluginKey,
                        ) as VoiceProcessingPlaceholderAction | undefined

                        if (action?.type === 'remove') {
                            replacementRanges.delete(action.id)
                            nextDecorations = nextDecorations.remove(
                                findPlaceholderDecorations(
                                    nextDecorations,
                                    action.id,
                                ),
                            )
                            return {
                                decorations: nextDecorations,
                                replacementRanges,
                            }
                        }
                        if (action?.type !== 'add') {
                            return {
                                decorations: nextDecorations,
                                replacementRanges,
                            }
                        }

                        nextDecorations = nextDecorations.remove(
                            findPlaceholderDecorations(
                                nextDecorations,
                                action.id,
                            ),
                        )
                        const position = Math.max(
                            0,
                            Math.min(
                                action.position,
                                transaction.doc.content.size,
                            ),
                        )
                        const decorationsToAdd = [
                            createPlaceholderDecoration({
                                id: action.id,
                                label: action.label,
                                position,
                            }),
                        ]
                        if (
                            action.replacementRange != null &&
                            action.replacementRange.from <
                                action.replacementRange.to
                        ) {
                            replacementRanges.set(
                                action.id,
                                action.replacementRange,
                            )
                        } else {
                            replacementRanges.delete(action.id)
                        }
                        return {
                            decorations: nextDecorations.add(
                                transaction.doc,
                                decorationsToAdd,
                            ),
                            replacementRanges,
                        }
                    },
                },
                props: {
                    decorations: (state) =>
                        voiceProcessingPlaceholderPluginKey.getState(state)
                            ?.decorations ?? DecorationSet.empty,
                },
            }),
        ]
    },
})

export function addVoiceProcessingPlaceholder(
    editor: Editor,
    params: {
        id: string
        label: string
        position: number
        replacementRange?: { from: number; to: number }
    },
): boolean {
    editor.view.dispatch(
        editor.state.tr.setMeta(voiceProcessingPlaceholderPluginKey, {
            type: 'add',
            ...params,
        } satisfies VoiceProcessingPlaceholderAction),
    )
    return getVoiceProcessingPlaceholderPosition(editor, params.id) != null
}

export function getVoiceProcessingPlaceholderPosition(
    editor: Editor,
    id: string,
): number | null {
    const decorations =
        voiceProcessingPlaceholderPluginKey.getState(editor.state)
            ?.decorations ?? DecorationSet.empty
    return findPlaceholderDecorations(decorations, id)[0]?.from ?? null
}

export function getVoiceProcessingReplacementRange(
    editor: Editor,
    id: string,
): { from: number; to: number } | null {
    return (
        voiceProcessingPlaceholderPluginKey
            .getState(editor.state)
            ?.replacementRanges.get(id) ?? null
    )
}

export function removeVoiceProcessingPlaceholder(
    editor: Editor,
    id: string,
): boolean {
    if (getVoiceProcessingPlaceholderPosition(editor, id) == null) {
        return false
    }
    editor.view.dispatch(
        editor.state.tr.setMeta(voiceProcessingPlaceholderPluginKey, {
            type: 'remove',
            id,
        } satisfies VoiceProcessingPlaceholderAction),
    )
    return true
}

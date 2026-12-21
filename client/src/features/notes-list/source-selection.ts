import type { NotesSourceSelection, NotesListSourceContext } from './types'

export function getSourceSelectionFromContext(
    sourceContext?: NotesListSourceContext,
): NotesSourceSelection {
    const sharedResourceId = sourceContext?.sharedResourceId?.trim()
    return sharedResourceId
        ? {
              type: 'sharedResource',
              sharedResourceId,
          }
        : { type: 'my' }
}

export function hasSourceContextChanged(
    oldContext?: NotesListSourceContext,
    newContext?: NotesListSourceContext,
): boolean {
    return (
        (oldContext?.sharedResourceId ?? '') !==
            (newContext?.sharedResourceId ?? '') ||
        (oldContext?.publicNoteId ?? '') !== (newContext?.publicNoteId ?? '') ||
        (oldContext?.publicToken ?? '') !== (newContext?.publicToken ?? '') ||
        (oldContext?.authorUserIds ?? []).join(':') !==
            (newContext?.authorUserIds ?? []).join(':')
    )
}

import { type EditorCommandRequest } from '../event-router'

function escapeEditorHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
}
export function buildAgentChatDraftTextCommand(
    text: string,
): EditorCommandRequest {
    return {
        target: 'agent-chat',
        routing: 'new-draft',
        operations: [
            {
                type: 'appendHtml',
                html: `<p>${escapeEditorHtml(text)}</p>`,
                plainText: text,
            },
            {
                type: 'focus',
                mode: 'focusWithoutHostScroll',
                force: true,
            },
        ],
    }
}
export function prepareInitialEditorCommand(
    command: EditorCommandRequest,
): EditorCommandRequest {
    if (command.target !== 'notes' || command.routing !== 'new-draft') {
        return command
    }
    const referenceOperations = command.operations.filter(
        (operation) => operation.type === 'insertReference',
    )
    if (referenceOperations.length === 0) {
        return command
    }
    const followUpOperations = command.operations.filter(
        (operation) => operation.type !== 'insertReference',
    )
    const contentEntities = referenceOperations
        .map((operation) => operation.contentEntity)
        .filter(
            (
                contentEntity,
            ): contentEntity is NonNullable<typeof contentEntity> =>
                contentEntity != null,
        )
    return {
        ...command,
        operations: [
            {
                type: 'setDocumentContent',
                content: {
                    type: 'doc',
                    content: [
                        ...referenceOperations.map((operation) => ({
                            type: 'memex-reference',
                            attrs: {
                                contentId: operation.contentEntityId,
                                tag_id: operation.tagId,
                                search_chunk_context:
                                    operation.searchChunkContext,
                            },
                        })),
                        {
                            type: 'paragraph',
                        },
                    ],
                },
                contentEntities:
                    contentEntities.length > 0 ? contentEntities : undefined,
            },
            ...followUpOperations,
        ],
    }
}

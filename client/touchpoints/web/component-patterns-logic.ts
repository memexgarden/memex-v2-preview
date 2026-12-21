import { Logic } from '@app/common/features/core/logic/logic'
import { toastManager } from '@/features/core/ui/coss/toast'

import type { ChatThread } from '@app/common/features/ai-chat/storage/types'
import { createChatThreadAgentState } from '@app/common/features/ai-chat/utils/chat-thread-messages'
import type { MemexEditorRef } from '@/features/editor/types'
import { extractTextFromTiptapJSON } from '@app/common/features/annotations/util/extract-text-from-tiptap'

const threadId = 'library-chat-example'
const timestamp = Date.UTC(2026, 10, 12, 10)
function message(
    role: 'user' | 'assistant',
    text: string,
    index: number,
): ChatThread['messages'][number] {
    return {
        id: 'library-message-' + index,
        threadId,
        createdAt: new Date(timestamp + index * 1000).toISOString(),
        role,
        type: 'text',
        content: { format: 2, parts: [{ type: 'text', text }] },
    }
}
const thread: ChatThread = {
    id: threadId,
    created_at: timestamp,
    updated_at: timestamp + 1000,
    type: 'chatThread',
    title: 'Accessible forms',
    reference_content_ids: [],
    message_schema_version: 2,
    agent_state: {
        ...createChatThreadAgentState(),
        // Threads without runtime metadata render the archived conversation notice.
        provider_runtime: {
            provider: 'codex',
            connection_id: 'library-preview',
            session_binding_id: threadId,
            state_generation: 1,
            runtime_version: 'preview',
            adapter_version: 'preview',
        },
    },
    messages: [
        message('user', 'What did I save about accessible forms?', 0),
        message(
            'assistant',
            'Your notes highlight two changes for the sign-up form.\n\n- **Keep labels visible** while people type.\n- **Put errors beside the field** and include an example of the expected format.',
            1,
        ),
    ],
}

export class ComponentPatternsLogic extends Logic<
    object,
    { entities: ChatThread[] }
> {
    constructor(deps: object) {
        super({ deps, initialState: { entities: [thread] } })
    }

    save = (event: { preventDefault(): void }) => {
        event.preventDefault()
        toastManager.add({
            title: 'Preview updated',
            type: 'success',
        })
    }

    private editor: MemexEditorRef | null = null
    composer = (editor: MemexEditorRef | null) => {
        this.editor = editor
    }
    cancel = () => this.editor?.clearContent()
    send = () => {
        if (!this.editor) return
        const text = extractTextFromTiptapJSON({
            content: this.editor.getEditorJSONState(),
        }).trim()
        if (!text) return
        const current = this.state.entities[0]
        const messages = [
            ...current.messages,
            message('user', text, current.messages.length),
        ]
        this.setState({ entities: [{ ...current, messages }] })
        this.editor.clearContent()
    }
}

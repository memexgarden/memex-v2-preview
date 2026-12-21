import type { AiExecutionRequest } from '../types'
import { AI_RUNTIME_CITATION_INSTRUCTION } from '@app/common/features/ai-runtime/citations'
import { formatAiRuntimeSourcesAsYAML } from '@app/common/features/ai-runtime/source-prompt'

/**
 * Builds only the current turn. Provider-native session state owns history,
 * except for earlier turns the session has not seen.
 */
export function buildCurrentTurn(input: AiExecutionRequest): string {
    const sections: string[] = []
    if (input.instructionProfile.instructions.trim()) {
        sections.push(
            `<instructions>\n${input.instructionProfile.instructions.trim()}\n</instructions>`,
        )
    }
    if (input.conversationHistory?.length) {
        sections.push(
            [
                '<earlier_conversation>',
                'These are the earlier messages of this conversation, which you have not seen in this session. Continue the conversation from them.',
                ...input.conversationHistory.map(
                    (turn) => `<${turn.role}>\n${turn.text}\n</${turn.role}>`,
                ),
                '</earlier_conversation>',
            ].join('\n'),
        )
    }
    if (input.sourcePackets.length) {
        sections.push(
            `<memex_sources>\n${formatAiRuntimeSourcesAsYAML({ sourcePackets: input.sourcePackets })}\n</memex_sources>`,
        )
    }
    sections.push(
        `<citation_contract>\n${AI_RUNTIME_CITATION_INSTRUCTION}\n</citation_contract>`,
    )
    if (input.resultContract.type === 'json') {
        sections.push(
            `<result_schema>\n${JSON.stringify(input.resultContract.schema)}\n</result_schema>`,
        )
    }
    sections.push(
        `<tool_policy>\n${JSON.stringify(input.toolPolicy)}\n</tool_policy>`,
    )
    sections.push(
        input.input.type === 'text'
            ? input.input.text
            : JSON.stringify(input.input.value),
    )
    return sections.join('\n\n')
}

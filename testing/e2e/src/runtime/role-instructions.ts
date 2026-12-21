import { readFile } from 'node:fs/promises'

import type { AgentRunRequest } from './types'

const ROLE_PROMPT_URLS: Record<AgentRunRequest['role'], URL> = {
    author: new URL('../../openhands/prompts/author.md', import.meta.url),
    tester: new URL('../../openhands/prompts/tester.md', import.meta.url),
    classifier: new URL(
        '../../openhands/prompts/classifier.md',
        import.meta.url,
    ),
    fixer: new URL('../../openhands/prompts/fixer.md', import.meta.url),
    validator: new URL('../../openhands/prompts/validator.md', import.meta.url),
}

export async function loadRoleInstructions(
    role: AgentRunRequest['role'],
): Promise<string> {
    return readFile(ROLE_PROMPT_URLS[role], 'utf8')
}

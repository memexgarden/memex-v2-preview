import type { TwitterBotUserInput, TwitterBotWorkflow } from '../types'

export function getOrCreateTwitterBotUser(
    deps: { twitterBotWorkflow: TwitterBotWorkflow },
    params: TwitterBotUserInput,
) {
    return deps.twitterBotWorkflow.getOrCreateUser(params)
}

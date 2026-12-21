import type {
    FetchSubredditByNameResult,
    FunctionHandlerDeps,
} from './save-content-entity-shared'

export async function fetchSubredditByNameForSave(
    deps: FunctionHandlerDeps,
    subredditName: string,
): Promise<FetchSubredditByNameResult> {
    return deps.services.reddit.fetchSubredditByName(subredditName)
}

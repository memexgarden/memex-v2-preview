import {
    discoverMemexActions,
    type DiscoverMemexActionsInput,
} from '@app/common/features/agent-actions'

export class AgentActionDiscoveryLogic {
    discover(input: Pick<DiscoverMemexActionsInput, 'request' | 'maxActions'>) {
        return discoverMemexActions({ surface: 'api', ...input })
    }
}

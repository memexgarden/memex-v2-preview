import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'

export class LandingAskChatSnapshotPlugin<
    State extends object,
> extends LogicPlugin<Record<string, never>, State> {
    constructor(initialState: State) {
        super({ deps: {}, initialState })
    }
}

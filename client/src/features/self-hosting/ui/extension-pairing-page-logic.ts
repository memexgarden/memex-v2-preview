import { Logic } from '@app/common/features/core/logic/logic'
import { getMemexWebRuntimeConfig } from '@/setup/api-url'

export class ExtensionPairingPageLogic extends Logic<
    Record<string, never>,
    {
        state: 'ready' | 'connecting' | 'connected' | 'error'
        error: string | null
    }
> {
    readonly request = (() => {
        const runtime = getMemexWebRuntimeConfig()
        const search = new URLSearchParams(window.location.search)
        const nonce = search.get('nonce') ?? ''
        const instanceId = search.get('instance') ?? ''
        return { runtime, nonce, instanceId }
    })()

    setPairingState = (
        value: 'ready' | 'connecting' | 'connected' | 'error',
    ) => {
        this.setState({ state: value })
    }
    setError = (value: string | null) => {
        this.setState({ error: value })
    }

    constructor(deps: Record<string, never>) {
        super({ deps, initialState: { state: 'ready', error: null } })
    }
}

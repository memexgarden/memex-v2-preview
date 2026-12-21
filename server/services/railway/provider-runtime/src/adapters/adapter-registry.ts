import type { AiRuntimeProvider } from '../types'
import type { ProviderProcessAdapter } from './provider-runtime-adapter'

export class ProviderAdapterRegistry {
    private readonly adapters: Map<AiRuntimeProvider, ProviderProcessAdapter>

    constructor(adapters: ProviderProcessAdapter[]) {
        this.adapters = new Map(
            adapters.map((adapter) => [adapter.provider, adapter]),
        )
    }

    get(provider: AiRuntimeProvider): ProviderProcessAdapter {
        const adapter = this.adapters.get(provider)
        if (!adapter)
            throw new Error(`No runtime adapter registered for ${provider}`)
        return adapter
    }

    list(): ProviderProcessAdapter[] {
        return [...this.adapters.values()]
    }
}

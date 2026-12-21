import {
    createAiRuntimeSourceRegistry,
    getAiRuntimeSourceReferenceToken,
    mergeAiRuntimeSourcePackets,
    parseAiRuntimeSourceRegistrationEnvelope,
    type AiExecutionStateChanges,
    type AiRuntimeSourcePacket,
    type AiRuntimeSourceRegistrationEnvelope,
    type AiRuntimeSourceRegistry,
} from '@app/common/features/ai-runtime'

export interface RegisteredSourceDelta {
    contentEntityIds: string[]
    contentProcessingRequestIds: string[]
}

export class ProviderExecutionSourceRegistry {
    private readonly registry: AiRuntimeSourceRegistry
    private readonly contentEntityIds = new Set<string>()
    private readonly contentProcessingRequestIds = new Set<string>()

    constructor(initialPackets: readonly AiRuntimeSourcePacket[]) {
        this.registry = createAiRuntimeSourceRegistry(initialPackets)
        for (const packet of initialPackets) {
            const rootContentEntityId = packet.metadata?.rootContentEntityId
            if (
                typeof rootContentEntityId === 'string' &&
                rootContentEntityId.trim()
            ) {
                this.contentEntityIds.add(rootContentEntityId)
            }
        }
    }

    get packets(): AiRuntimeSourcePacket[] {
        return this.registry.packets
    }

    register(value: unknown): RegisteredSourceDelta {
        const envelope = parseAiRuntimeSourceRegistrationEnvelope(value)
        if (!envelope.sourcePackets) {
            throw new Error('source_payload_missing')
        }
        mergeAiRuntimeSourcePackets(this.registry, envelope.sourcePackets)
        this.addEffects(envelope)
        return {
            contentEntityIds: envelope.contentEntityIds,
            contentProcessingRequestIds: envelope.contentProcessingRequestIds,
        }
    }

    getReferenceToken(sourceId: string): string {
        const index = this.registry.packets.findIndex(
            (packet) => packet.id === sourceId,
        )
        if (index < 0) {
            throw new Error(
                `Registered source ${sourceId} has no execution reference handle`,
            )
        }
        return getAiRuntimeSourceReferenceToken(index)
    }

    getCumulativeStateChanges(): AiExecutionStateChanges {
        const contentEntityIds = [...this.contentEntityIds]
        const contentProcessingRequestIds = [
            ...this.contentProcessingRequestIds,
        ]
        return {
            ...(contentEntityIds.length ? { contentEntityIds } : {}),
            ...(contentProcessingRequestIds.length
                ? { contentProcessingRequestIds }
                : {}),
        }
    }

    private addEffects(envelope: AiRuntimeSourceRegistrationEnvelope): void {
        for (const id of envelope.contentEntityIds) {
            this.contentEntityIds.add(id)
        }
        for (const id of envelope.contentProcessingRequestIds) {
            this.contentProcessingRequestIds.add(id)
        }
    }
}

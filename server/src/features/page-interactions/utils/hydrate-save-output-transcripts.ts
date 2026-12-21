import type {
    ContentEntity,
    FunctionHandlerDeps,
    SaveContentOutput,
} from './save-content-entity-shared'

import { hydrateUnloadedTranscripts } from '../../../utils/hydrate-content-entity-bodies'

// Save responses carry media transcripts as they did while transcripts were
// stored inline in metadata: entities built from stored rows get their
// stored transcripts loaded back.
export async function hydrateSaveOutputTranscripts<T extends SaveContentOutput>(
    output: T,
    deps: FunctionHandlerDeps,
): Promise<T> {
    const loads = new Map<ContentEntity, Promise<ContentEntity>>()
    const load = (entity: ContentEntity): Promise<ContentEntity> => {
        let loaded = loads.get(entity)
        if (!loaded) {
            loaded = hydrateUnloadedTranscripts(
                deps.storage.contentBodies,
                entity,
            )
            loads.set(entity, loaded)
        }
        return loaded
    }
    const [entity, entities] = await Promise.all([
        load(output.entity),
        Promise.all(output.entities.map(load)),
    ])
    return { ...output, entity, entities }
}

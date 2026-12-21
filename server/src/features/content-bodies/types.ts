import type { ContentBodiesLogic } from './logic/content-bodies-logic'

export type ContentBodiesWorkflow = Pick<
    ContentBodiesLogic,
    'offloadMetadataBodies'
>

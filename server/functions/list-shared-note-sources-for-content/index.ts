import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    listSharedNoteSourcesForContent,
    listSharedNoteSourcesForContentOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/list-shared-note-sources-for-content.ts'

const handler = createFunctionHandler(
    listSharedNoteSourcesForContentOptions,
    listSharedNoteSourcesForContent,
)

Deno.serve(handler)

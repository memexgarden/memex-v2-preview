/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    saveUserLibraryEntry,
    saveUserLibraryEntryOptions,
} from '../_shared/vendored/server-src/features/page-interactions/functions/save-user-library-entry.ts'

const handler = createFunctionHandler(
    saveUserLibraryEntryOptions,
    saveUserLibraryEntry,
)

Deno.serve(handler)

/// <reference lib="deno.ns" />
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  addNoteToContent,
  addNoteToContentOptions,
} from "../_shared/vendored/server-src/features/page-interactions/functions/add-note-to-content.ts";

const handler = createFunctionHandler(
  addNoteToContentOptions,
  addNoteToContent,
);

Deno.serve(handler);

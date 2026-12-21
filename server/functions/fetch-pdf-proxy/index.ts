/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    fetchPdfProxy,
    fetchPdfProxyOptions,
} from '../_shared/vendored/server-src/features/page-interactions/functions/fetch-pdf-proxy.ts'

const handler = createFunctionHandler(fetchPdfProxyOptions, fetchPdfProxy)

Deno.serve(handler)

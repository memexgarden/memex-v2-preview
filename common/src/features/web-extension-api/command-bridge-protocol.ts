import { z } from 'zod'

/**
 * Commands a Memex web app page sends to the browser extension through the
 * extension's static content script. The page writes a request element and
 * dispatches the request event; the content script relays allowlisted
 * commands to the background and answers with a response element and event.
 * The content script relays only on pages whose origin the background
 * confirms as a configured Memex instance, and announces that with the ready
 * element and event.
 */
export const MEMEX_EXTENSION_COMMAND_REQUEST_EVENT =
    'memex-extension-command-request-v1' as const
export const MEMEX_EXTENSION_COMMAND_RESPONSE_EVENT =
    'memex-extension-command-response-v1' as const
export const MEMEX_EXTENSION_COMMAND_READY_EVENT =
    'memex-extension-command-ready-v1' as const
export const MEMEX_EXTENSION_COMMAND_REQUEST_ELEMENT_PREFIX =
    'memex-extension-command-request-' as const
export const MEMEX_EXTENSION_COMMAND_RESPONSE_ELEMENT_PREFIX =
    'memex-extension-command-response-' as const
export const MEMEX_EXTENSION_COMMAND_READY_ELEMENT_ID =
    'memex-extension-command-ready' as const

/** Runtime message from the content script: is my page a configured Memex instance? */
export const MEMEX_EXTENSION_COMMAND_ORIGIN_CHECK_MESSAGE =
    'MEMEX_EXTENSION_COMMAND_ORIGIN_CHECK' as const

export const MEMEX_EXTENSION_COMMAND_REQUEST_MAX_LENGTH = 4_096

export const MEMEX_EXTENSION_COMMAND_REQUEST_ID_PATTERN = /^[a-f0-9]{32}$/

export const MEMEX_EXTENSION_COMMANDS = {
    kindleImportStartLogin: 'START_KINDLE_IMPORT_LOGIN',
    kindleImportForceSync: 'FORCE_KINDLE_IMPORT_SYNC',
    substackImportStart: 'START_SUBSTACK_IMPORT',
    openPageAndScrollToSelector: 'OPEN_PAGE_AND_SCROLL_TO_SELECTOR',
    openPageWithSidebar: 'OPEN_PAGE_WITH_SIDEBAR',
} as const

const marketplaceDomainSchema = z.string().min(1).max(253)
const entityIdSchema = z.string().min(1).max(256)

export const memexExtensionCommandSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal(MEMEX_EXTENSION_COMMANDS.kindleImportStartLogin),
        marketplaceDomain: marketplaceDomainSchema.optional(),
        syncsPerDay: z.number().int().positive().max(1_440).optional(),
    }),
    z.object({
        type: z.literal(MEMEX_EXTENSION_COMMANDS.kindleImportForceSync),
        marketplaceDomain: marketplaceDomainSchema.optional(),
    }),
    z.object({
        type: z.literal(MEMEX_EXTENSION_COMMANDS.substackImportStart),
        url: z.string().url().max(2_048),
        mode: z.enum(['backfill', 'delta', 'single-post']).optional(),
        limit: z.number().int().positive().optional(),
        since: z.string().max(64).nullable().optional(),
    }),
    z.object({
        type: z.literal(MEMEX_EXTENSION_COMMANDS.openPageAndScrollToSelector),
        contentId: entityIdSchema,
        selectorId: entityIdSchema,
        threadId: entityIdSchema.optional(),
    }),
    z.object({
        type: z.literal(MEMEX_EXTENSION_COMMANDS.openPageWithSidebar),
        url: z
            .string()
            .url()
            .regex(/^https?:/i)
            .max(4_000),
    }),
])

export type MemexExtensionCommand = z.infer<typeof memexExtensionCommandSchema>

/** A response carries a status and an optional message, never data. */
export const memexExtensionCommandResponseSchema = z.object({
    status: z.enum(['success', 'error']),
    message: z.string().optional(),
})

export type MemexExtensionCommandResponse = z.infer<
    typeof memexExtensionCommandResponseSchema
>

export const memexExtensionCommandOriginCheckResponseSchema = z.object({
    isConfiguredInstance: z.boolean(),
})

export type MemexExtensionCommandOriginCheckResponse = z.infer<
    typeof memexExtensionCommandOriginCheckResponseSchema
>

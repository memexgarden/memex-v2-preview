import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { buildSharedReadPath } from '@app/common/features/sharing/shared-link-url'
import type { SearchContentLightweightOutput } from '@app/common/features/cloud-functions/services/types'
import type { FunctionHandlerDeps } from '../../functions/types'
import {
    buildMemexAppHtml,
    MEMEX_APP_MIME_TYPE,
    MEMEX_APP_RESOURCE_URI,
} from './memex-app-html'

type AppContext = {
    userDeps: FunctionHandlerDeps
    enforceScopes: boolean
    grantedScopes?: readonly string[]
    authType?: 'session' | 'oauth' | 'apiKey' | 'runtime'
}

function requireReadScope(context: AppContext) {
    if (context.enforceScopes && !context.grantedScopes?.includes('api:read')) {
        throw new Error('Connector token is missing required scope: api:read')
    }
}

async function searchLibrary(
    context: AppContext,
    query: string,
    limit: number,
): Promise<SearchContentLightweightOutput> {
    requireReadScope(context)
    const response = await context.userDeps.mcpRuntimeWorkflow.searchContentApi(
        {
            query,
            responseMode: 'lightweight',
            searchMode: 'lexical',
            enableRerank: false,
            sortBy: 'date-desc',
            limit,
        },
        context.userDeps,
    )
    return response as SearchContentLightweightOutput
}

export function registerMemexApp(server: McpServer, context: AppContext) {
    if (context.authType === 'runtime') {
        return
    }

    server.registerResource(
        'Memex web app',
        MEMEX_APP_RESOURCE_URI,
        { mimeType: MEMEX_APP_MIME_TYPE },
        async () => {
            const appOrigin = context.userDeps.mcpRuntimeWorkflow.appOrigin
            return {
                contents: [
                    {
                        uri: MEMEX_APP_RESOURCE_URI,
                        mimeType: MEMEX_APP_MIME_TYPE,
                        text: buildMemexAppHtml(appOrigin),
                        _meta: {
                            ui: {
                                domain: appOrigin,
                                csp: {
                                    connectDomains: [],
                                    resourceDomains: [],
                                    frameDomains: [appOrigin],
                                },
                            },
                            'openai/ui': {
                                availableDisplayModes: ['fullscreen'],
                            },
                        },
                    },
                ],
            }
        },
    )

    server.registerTool(
        'open_memex',
        {
            title: 'Open Memex',
            description: 'Open the full Memex web app beside a conversation.',
            annotations: { readOnlyHint: false, destructiveHint: true },
            inputSchema: {},
            _meta: {
                ui: {
                    resourceUri: MEMEX_APP_RESOURCE_URI,
                    visibility: ['app'],
                },
                'openai/ui': {
                    entrypoints: [{ type: 'global' }, { type: 'thread' }],
                },
            },
        },
        async () => {
            requireReadScope(context)
            if (
                context.enforceScopes &&
                !context.grantedScopes?.includes('api:write')
            ) {
                throw new Error(
                    'Opening the full Memex app requires api:read and api:write. Reconnect Memex with both scopes.',
                )
            }
            if (!context.userDeps.userId) {
                throw new Error('Sign in to Memex before opening the app.')
            }
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: 'Opened the Memex web app.',
                    },
                ],
                _meta: { memexAppUserId: context.userDeps.userId },
            }
        },
    )

    server.registerTool(
        'search_memex_mentions',
        {
            title: 'Find Memex items to mention',
            description: 'Find saved Memex items for the ChatGPT composer.',
            annotations: { readOnlyHint: true, destructiveHint: false },
            inputSchema: { query: z.string() },
            _meta: {
                ui: { visibility: ['app'] },
                'openai/extensions': { 'mentions/search': {} },
            },
        },
        async ({ query }) => {
            const response = await searchLibrary(context, query, 8)
            if (response.error) {
                throw new Error(response.error)
            }
            const items = response.results.map((result) => {
                const title =
                    result.context.title ||
                    result.context.headline ||
                    result.context.description ||
                    result.url ||
                    'Untitled item'
                return {
                    type: 'resource_link' as const,
                    uri: `${context.userDeps.mcpRuntimeWorkflow.appOrigin}${buildSharedReadPath({ contentId: result.contentEntityId })}`,
                    name: title,
                    title,
                    description: [
                        result.type,
                        result.context.subtitle || result.context.publisher,
                    ]
                        .filter(Boolean)
                        .join(' · '),
                }
            })
            return {
                content: [],
                structuredContent: { items },
            }
        },
    )
}

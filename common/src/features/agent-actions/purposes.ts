import { z } from 'zod'
import {
    SHARING_VIEWS_FEATURE_FLAG_ID,
    type FeatureFlagId,
} from '../feature-flags/types'
import type { MemexActionId } from './types'

export interface MemexActionPurposeDefinition {
    id: string
    /** Tells a client when to open this purpose. */
    description: string
    /** Hides the purpose unless this flag is enabled for the user. */
    featureFlagId?: FeatureFlagId
    /** Short descriptions that replace the catalog text at this stage. */
    actions: Readonly<Partial<Record<MemexActionId, string>>>
}

/**
 * The actions that external MCP clients can reach, grouped by what the client
 * wants to do. An action that is in no purpose cannot be discovered or executed
 * by those clients. The provider runtime of in-app chat is not limited by this.
 */
export const MEMEX_ACTION_PURPOSES = [
    {
        id: 'search_library',
        description: 'Use if the answer may be in what the user saved.',
        actions: {
            'library.search': 'Use if you have one specific query.',
            'library.multi_search':
                'Use if a broad question needs several queries.',
            'library.inspect_contents':
                'Use if you need the full text of search results. Cite their URLs.',
            'library.search_pdf': 'Use if the answer is inside saved PDFs.',
            'annotations.list_for_content':
                'Use if you need the notes on a saved item.',
        },
    },
    {
        id: 'fetch_url',
        description:
            'Use if you have a URL and need its content, or want to save it.',
        actions: {
            'library.get_saved_content_by_url':
                'Use first if the URL may already be saved.',
            'library.save_url':
                'Use if the user wants a URL saved. This adds it to their library.',
            'content.get':
                'Use if you need a social post or video without saving it (mode "fetch"). It costs credits.',
            'library.get_transcript':
                'Use if you need the transcript of a saved video or audio item.',
            'library.get_html': 'Use if you need the text of a saved page.',
            'library.get_pdf_document':
                'Use if you need the text of a saved PDF.',
        },
    },
    {
        id: 'modify_library',
        description: 'Use if you need to change tags, views, or notes.',
        actions: {
            'tags.search': 'Use if you need the existing tags.',
            'tags.create': 'Use if you need a new tag.',
            'tags.update': 'Use if you need to edit a tag.',
            'tags.delete': 'Use if you need to delete a tag.',
            'tags.ensure_on_contents':
                'Use if you need to add a tag to saved items.',
            'tags.remove_from_contents':
                'Use if you need to remove a tag from saved items.',
            'tags.ensure_in_folder':
                'Use if you need to move a tag into a folder.',
            'library.list_content_tags':
                'Use if you need the tags of a saved item.',
            'views.list': 'Use if you need the saved views.',
            'views.get': 'Use if you need the details of one view.',
            'views.create': 'Use if you need a new view.',
            'views.update': 'Use if you need to edit a view.',
            'views.delete': 'Use if you need to delete a view.',
            'views.enqueue_auto_tag_backfill':
                'Use if a view should apply its AI filters to existing items.',
            'annotations.create': 'Use if you need to add a note or highlight.',
            'library.save_entity':
                'Use if you need to save content that has no URL.',
        },
    },
    {
        id: 'sharing',
        description:
            'Use if you need to share something or open a shared link.',
        featureFlagId: SHARING_VIEWS_FEATURE_FLAG_ID,
        actions: {
            'sharing.list_links': 'Use if you need what is already shared.',
            'sharing.create_link': 'Use if you need to share a saved item.',
            'sharing.update_visited_link':
                'Use if you need to rename a visited shared link.',
            'sharing.delete_visited_link':
                'Use if you need to remove a visited shared link.',
            'views.share': 'Use if you need to share a view.',
            'views.delete_share_link':
                'Use if you need to stop sharing a view.',
            'views.join': 'Use if the user wants to join a shared view.',
        },
    },
    {
        id: 'buy_credits',
        description: 'Use if the user is out of credits or wants more.',
        actions: {
            'billing.checkout':
                'Use to buy a credit pack, or to get a payment link for the user.',
        },
    },
] as const satisfies readonly MemexActionPurposeDefinition[]

export type MemexActionPurposeId = (typeof MEMEX_ACTION_PURPOSES)[number]['id']

/** The discover_actions contract that external MCP clients see. */
export const MCP_PURPOSE_DISCOVERY_TOOL = {
    description:
        'Use with no input to list what Memex can do. Use again with a purpose to get its actions.',
    inputSchema: {
        purpose: z
            .enum(
                MEMEX_ACTION_PURPOSES.map(({ id }) => id) as [
                    MemexActionPurposeId,
                    ...MemexActionPurposeId[],
                ],
            )
            .optional()
            .describe('A purpose returned by an earlier call.'),
    },
}

export function getMemexActionPurpose(
    actionId: MemexActionId,
): MemexActionPurposeDefinition | undefined {
    return (
        MEMEX_ACTION_PURPOSES as readonly MemexActionPurposeDefinition[]
    ).find((purpose) => actionId in purpose.actions)
}

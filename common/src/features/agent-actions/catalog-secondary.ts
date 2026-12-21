import type { MemexActionDefinition } from './types'
import {
    AGENT_APPROVAL_REQUIRED,
    defineAction,
    defineHeadlessAction,
} from './catalog-define'
import { MCP_CHECKOUT_INPUT_SCHEMA } from './mcp-checkout'

// The second half of MEMEX_ACTION_CATALOG, in its order.
export const MEMEX_SECONDARY_ACTIONS: readonly MemexActionDefinition[] = [
    defineHeadlessAction({
        id: 'library.get_html',
        title: 'Read saved HTML',
        description:
            'Read the sanitized HTML or normalized text stored for a saved Memex item without exposing extension DOM state.',
        intents: ['html', 'page source', 'read page', 'extract text'],
        effect: 'read',
        approval: 'none',
        requiredScopes: ['api:read'],
        inputSummary:
            'Input: { contentId, format?: "sanitized_html" | "text" }.',
    }),
    defineHeadlessAction({
        id: 'library.get_transcript',
        title: 'Read a transcript',
        description:
            'Read the canonical transcript for a saved video, including timestamps and speaker metadata when available.',
        intents: ['transcript', 'captions', 'video text'],
        effect: 'read',
        approval: 'none',
        requiredScopes: ['api:read'],
        inputSummary:
            'Input: { contentId, format?: "segments" | "text" | "srt" | "vtt" }.',
    }),
    defineHeadlessAction({
        id: 'library.get_pdf_document',
        title: 'Read a PDF document',
        description:
            'Read normalized text and page metadata for a saved PDF, optionally restricted to selected pages.',
        intents: ['pdf', 'document', 'pages', 'read pdf'],
        effect: 'read',
        approval: 'none',
        requiredScopes: ['api:read'],
        inputSummary: 'Input: { contentId, pages?: number[] }.',
    }),
    defineHeadlessAction({
        id: 'library.search_pdf',
        title: 'Search saved PDFs',
        description:
            'Search within one or more saved PDFs and return page-numbered matching snippets.',
        intents: ['search pdf', 'pdf snippets', 'find in document'],
        effect: 'read',
        approval: 'none',
        requiredScopes: ['api:read'],
        inputSummary: 'Input: { contentIds: string[], query, limit? }.',
    }),
    defineHeadlessAction({
        id: 'library.list_content_tags',
        title: 'List tags on saved content',
        description:
            'List the stable tag entities currently attached to a saved content item.',
        intents: ['content tags', 'item labels', 'list tags on item'],
        effect: 'read',
        approval: 'none',
        requiredScopes: ['api:read'],
        inputSummary: 'Input: { contentId }.',
    }),
    defineHeadlessAction({
        id: 'tags.remove_from_contents',
        title: 'Remove a tag from saved content',
        description:
            'Remove one exact tag from one or more saved content items and report which items changed.',
        intents: ['remove tag', 'untag content'],
        effect: 'write',
        completionEvidence: 'self_verified',
        approval: AGENT_APPROVAL_REQUIRED,
        requiredScopes: ['api:write'],
        inputSummary:
            'Input: { contentIds: string[], tagId? } or { contentIds: string[], tagName? }; supply exactly one tag identity.',
    }),
    defineHeadlessAction({
        id: 'agent.threads.list',
        title: 'List agent threads',
        description:
            'List persisted AI chat threads with optional text, content-reference, and View filters.',
        intents: ['chat history', 'list chats', 'agent threads'],
        effect: 'read',
        approval: 'none',
        requiredScopes: ['api:read'],
        inputSummary:
            'Input: { query?, referenceContentEntityId?, viewIds?, limit?, cursor? }.',
    }),
    defineHeadlessAction({
        id: 'agent.threads.get',
        title: 'Read an agent thread',
        description:
            'Read one persisted agent thread as normalized ordered messages with its current run state.',
        intents: ['read chat', 'get thread', 'chat messages'],
        effect: 'read',
        approval: 'none',
        requiredScopes: ['api:read'],
        inputSummary: 'Input: { threadId }.',
    }),
    defineHeadlessAction({
        id: 'agent.threads.list_references',
        title: 'List agent thread references',
        description:
            'Resolve the saved content entities referenced by one persisted agent thread.',
        intents: ['chat references', 'thread sources', 'agent sources'],
        effect: 'read',
        approval: 'none',
        requiredScopes: ['api:read'],
        inputSummary: 'Input: { threadId }.',
    }),
    defineHeadlessAction({
        id: 'agent.threads.delete',
        title: 'Delete an agent thread',
        description: 'Delete one persisted AI chat thread by stable ID.',
        intents: ['delete chat', 'remove thread'],
        effect: 'write',
        approval: AGENT_APPROVAL_REQUIRED,
        requiredScopes: ['api:write'],
        inputSummary: 'Input: { threadId }.',
    }),
    defineAction({
        id: 'dashboard.show_search',
        title: 'Show a dashboard search',
        description:
            'Set the visible dashboard search query and supported human-readable filters, run the search, and show the results in the Search surface.',
        intents: ['dashboard search', 'show search', 'search in ui'],
        effect: 'read',
        approval: 'none',
        requiredScopes: [],
        targets: ['dashboard-ui'],
        bindings: { mcp: 'execute_action' },
        inputSummary:
            'Input: { query?, tags?: visibleTagName[], tagMatchStrategy?, contentTypes?, dateFrom?, dateTo?, sortBy?, limit?, includeNotes? }. Database and session IDs are not accepted.',
        outputDescription:
            'Confirmation of the visible Search surface, query, and applied human-readable filters.',
    }),
    defineAction({
        id: 'dashboard.select_view',
        title: 'Select a dashboard view',
        description:
            'Select one saved view by its visible title and show its filtered results in the dashboard Search surface.',
        intents: ['select view', 'show view', 'view in dashboard'],
        effect: 'read',
        approval: 'none',
        requiredScopes: [],
        targets: ['dashboard-ui'],
        bindings: { mcp: 'execute_action' },
        inputSummary:
            'Input: { title: visibleViewTitle }. Database and public-token IDs are not accepted.',
        outputDescription:
            'Confirmation of the visible Search surface and selected view title.',
    }),
    ...(
        [
            ['dashboard.open_views', 'Views'],
            ['dashboard.open_settings', 'Settings'],
        ] as const
    ).map(([id, surface]) =>
        defineAction({
            id,
            title: `Open dashboard ${surface}`,
            description: `Open the visible dashboard ${surface} surface without reading or changing its data.`,
            intents: [
                `open ${surface.toLowerCase()}`,
                `show ${surface.toLowerCase()}`,
                `${surface.toLowerCase()} ui`,
            ],
            effect: 'read',
            approval: 'none',
            requiredScopes: [],
            targets: ['dashboard-ui'],
            bindings: { mcp: 'execute_action' },
            inputSummary: 'No input.',
            outputDescription: `Confirmation that the ${surface} surface is visible.`,
        }),
    ),
    defineHeadlessAction({
        id: 'x.credentials.status',
        title: 'Check own X credential status',
        description:
            'Check whether the authenticated user has valid own X/Twitter developer credentials. Returns field-presence metadata only, never keys, masked suffixes or tokens.',
        intents: [
            'twitter keys',
            'x credentials',
            'own x keys',
            'twitter setup',
        ],
        effect: 'read',
        approval: 'none',
        requiredScopes: ['api:read'],
        inputSummary:
            'No input. Returns credential status, configured field names and validation timestamps only.',
    }),
    defineHeadlessAction({
        id: 'x.credentials.prepare',
        title: 'Prepare secure own X credential setup',
        description:
            'Prepare a ten-minute, account-bound public-key envelope for setting own X/Twitter keys without exposing raw credentials to an agent. Encrypt keys inside private browser/runtime code before returning anything to the model.',
        intents: [
            'set twitter keys',
            'set x credentials',
            'own x keys',
            'twitter setup',
        ],
        effect: 'write',
        approval: 'none',
        requiredScopes: ['api:write'],
        inputSummary:
            'No input. Returns setupToken, publicKey (base64 SPKI ECDH P-256), expiresAt, requiredFields and optionalFields. Encrypt JSON credentials using an ephemeral ECDH P-256 key pair and derived AES-GCM-256 key, a random 12-byte IV and setupToken as UTF-8 additionalData. Send only the encrypted envelope to x.credentials.save. Never print raw keys or include them in tool arguments.',
    }),
    defineHeadlessAction({
        id: 'x.credentials.save',
        title: 'Save encrypted own X credentials',
        description:
            'Validate and securely store the authenticated user’s own X/Twitter credentials from an encrypted setup envelope. Reuses Settings validation and X-sync key-change hooks. No credential readback is available; returns status metadata only.',
        intents: [
            'set twitter keys',
            'save x credentials',
            'own x keys',
            'twitter setup',
        ],
        effect: 'write',
        approval: 'none',
        requiredScopes: ['api:write'],
        inputSummary:
            'Input: { setupToken, encryptedCredentials: { publicKey, iv, ciphertext } }. The nested fields are base64 SPKI sender public key, IV and AES-GCM ciphertext. Use x.credentials.prepare first. The encrypted JSON must contain apiKey, apiKeySecret, accessToken, accessTokenSecret; bearerToken, clientId and clientSecret are optional. Raw credentials, user IDs and extra fields are rejected. Saving validates with X and may reconfigure an existing X-sync listener on the user’s app; it does not start a history import.',
    }),
    defineHeadlessAction({
        id: 'settings.get',
        title: 'Read safe settings',
        description:
            'Read an allow-listed, secret-free projection of ordinary Memex preferences. Credentials, API keys, feature flags, pairing state, and account controls are never returned.',
        intents: ['settings', 'preferences', 'configuration'],
        effect: 'read',
        approval: 'none',
        requiredScopes: ['api:read'],
        inputSummary: 'Input: { sections?: safeSettingSection[] }.',
    }),
    defineHeadlessAction({
        id: 'settings.update',
        title: 'Update safe settings',
        description:
            'Update only explicitly allow-listed ordinary preferences by stable setting path. Secret, feature-flag, pairing, authentication, and account paths are rejected.',
        intents: ['update settings', 'set preference', 'configure memex'],
        effect: 'write',
        approval: 'none',
        requiredScopes: ['api:write'],
        inputSummary:
            'Input: { updates: [{ path: safeSettingPath, value }] }. Paths cover shortcuts, colors, date formats, safe AI defaults, themes, in-page UI, and result templates.',
    }),
    defineHeadlessAction({
        id: 'settings.update_blocklist',
        title: 'Update the site blocklist',
        description:
            'Replace the exact site-pattern blocklist used by the extension after validating every pattern.',
        intents: ['blocklist', 'blocked sites', 'exclude website'],
        effect: 'write',
        approval: 'none',
        requiredScopes: ['api:write'],
        inputSummary: 'Input: { patterns: string[] }.',
    }),
    defineHeadlessAction({
        id: 'profile.get',
        title: 'Read the public profile',
        description:
            'Read the authenticated user’s public Memex profile without private account fields.',
        intents: ['profile', 'public profile', 'memex handle'],
        effect: 'read',
        approval: 'none',
        requiredScopes: ['api:read'],
        inputSummary: 'No input.',
    }),
    defineHeadlessAction({
        id: 'profile.update',
        title: 'Update the public profile',
        description:
            'Update allow-listed public profile fields such as name, bio, handle, picture, and social links.',
        intents: ['edit profile', 'update bio', 'set memex handle'],
        effect: 'external',
        approval: AGENT_APPROVAL_REQUIRED,
        requiredScopes: ['api:write'],
        inputSummary:
            'Input: any non-empty subset of { name, bio, memexHandle, picture, socialLinks }.',
    }),
    defineHeadlessAction({
        id: 'library.save_entity',
        title: 'Save a normalized content entity',
        description:
            'Save a normalized non-URL content entity through the canonical content ingestion boundary.',
        intents: ['save entity', 'import content', 'save normalized content'],
        effect: 'write',
        approval: AGENT_APPROVAL_REQUIRED,
        requiredScopes: ['api:write'],
        inputSummary:
            'Input: { contentEntity, waitForFetch?, waitForEnrichment?, waitForIndexing? }.',
    }),
    defineHeadlessAction({
        id: 'annotations.list_for_content',
        title: 'List notes and annotations',
        description:
            'List annotations, replies, and related tag entities for one saved content item.',
        intents: ['notes', 'annotations', 'comments', 'read notes'],
        effect: 'read',
        approval: 'none',
        requiredScopes: ['api:read'],
        inputSummary: 'Input: { contentId, includePrivate?, includeShared? }.',
    }),
    defineHeadlessAction({
        id: 'sharing.update_visited_link',
        title: 'Rename a visited shared link',
        description:
            'Update the local alias for a previously visited shared search link.',
        intents: ['rename shared link', 'visited link alias'],
        effect: 'write',
        approval: 'none',
        requiredScopes: ['api:write'],
        inputSummary: 'Input: { linkId, title }.',
    }),
    defineHeadlessAction({
        id: 'sharing.delete_visited_link',
        title: 'Remove a visited shared link',
        description:
            'Remove a previously visited shared search link from the authenticated user’s history.',
        intents: ['remove shared link', 'delete visited link'],
        effect: 'write',
        approval: AGENT_APPROVAL_REQUIRED,
        requiredScopes: ['api:write'],
        inputSummary: 'Input: { linkId }.',
    }),
    defineHeadlessAction({
        id: 'views.join',
        title: 'Join a shared view',
        description:
            'Join a shared Memex view using its public or invite token.',
        intents: ['join view', 'shared view', 'accept view invite'],
        effect: 'write',
        approval: 'none',
        requiredScopes: ['api:write'],
        inputSummary: 'Input: { token, role: "viewer" | "writer" }.',
    }),
    defineHeadlessAction({
        id: 'views.enqueue_auto_tag_backfill',
        title: 'Backfill view auto-tags',
        description:
            'Enqueue the established auto-tagging backfill workflow for the AI filters owned by a saved view.',
        intents: ['backfill view tags', 'auto tag view', 'apply view rule'],
        effect: 'write',
        approval: AGENT_APPROVAL_REQUIRED,
        requiredScopes: ['api:write'],
        inputSummary:
            'Input: { viewId }. Managed auto-tagging rule IDs are resolved internally.',
    }),
    defineAction({
        id: 'billing.checkout',
        title: 'Buy credits',
        description:
            'Buy a Memex credit pack. With a Stripe Shared Payment Token the pack is paid and the credits are added right away; without one the result is a payment link for the user, valid 7 days. Ask once and give the link to the user.',
        intents: ['buy credits', 'top up', 'out of credits', 'credit pack'],
        effect: 'external',
        approval: AGENT_APPROVAL_REQUIRED,
        requiredScopes: ['api:write'],
        bindings: { mcp: 'checkout', api: 'checkout' },
        mcp: { inputSchema: MCP_CHECKOUT_INPUT_SCHEMA, order: 11 },
        inputSummary:
            'Input: { planId: "credit-pack-1000" | "credit-pack-2625" | "credit-pack-5500" | "credit-pack-12500", payment?: { provider: "stripe", sharedPaymentToken } }. Ask the user before paying. Without payment, give the user the returned checkoutUrl.',
        outputDescription:
            'status "succeeded" with usageBalanceMicrosGranted, "requires_action" or "processing" with paymentIntentId, or "payment_link" with checkoutUrl.',
    }),
    defineHeadlessAction({
        id: 'account.create_api_key',
        title: 'Get the account API key',
        description:
            'Return the account API key, creating it when the account has none. The key authenticates REST and MCP calls as this account through the X-Api-Key header. Only a sign-in session may call it: run it over REST with the session access token; API keys and MCP tokens are refused.',
        intents: ['api key', 'account key', 'create api key', 'agent setup'],
        effect: 'write',
        approval: AGENT_APPROVAL_REQUIRED,
        requiredScopes: ['api:write'],
        inputSummary:
            'No input. Returns { apiKey, userId }: the existing key, or a new one when the account had none.',
    }),
    defineHeadlessAction({
        id: 'content.get',
        title: 'Get the content of a social URL',
        description:
            'Fetch the full content of a social post, profile or video URL (X, YouTube, TikTok, Instagram, Facebook, LinkedIn, Reddit, Rumble), transcript included. Mode "save" adds it to the library at the save price; mode "fetch" only returns it, at half that price. Web pages and PDFs are not supported.',
        intents: ['fetch url', 'read without saving', 'transcript', 'post'],
        effect: 'external',
        approval: AGENT_APPROVAL_REQUIRED,
        requiredScopes: ['api:write'],
        inputSummary:
            'Input: { url, mode?: "fetch" or "save" (default) }. Both modes spend credits.',
        outputDescription:
            'mode "fetch": { content: { contentType, entity, relatedEntities, providerResponses, storage } }. mode "save": { contentEntityId, sources, annotations }.',
    }),
]

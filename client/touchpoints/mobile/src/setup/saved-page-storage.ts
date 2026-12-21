import { createClient } from '@supabase/supabase-js'
import { PageInteractionsStorage } from '@app/common/features/page-interactions/storage'
import { withMemexApiRequests } from '@app/common/features/self-hosting/api-client-fetch'
import type { CommonDatabase } from '@app/common/storage/database-client-types'
import type { SavedPageContext } from '~/features/welcome/background/saved-page'
import { SavedPageStorage } from '~/features/welcome/storage/saved-page'

export function createSavedPageStorage(context: SavedPageContext) {
    const client = createClient<CommonDatabase>(
        context.apiUrl,
        context.publishableKey,
        {
            accessToken: async () => context.authSession.accessToken,
            global: {
                fetch: withMemexApiRequests(fetch, [context.apiUrl]),
            },
        },
    )
    return {
        processingRequests: new SavedPageStorage({
            client,
            userId: context.userId,
        }),
        pageInteractions: new PageInteractionsStorage({ storage: client }),
    }
}

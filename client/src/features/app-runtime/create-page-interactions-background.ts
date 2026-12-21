import type { BackgroundModuleDeps } from '@/background-worker/common'
import { PageInteractionsBackground } from '@/features/page-interactions/background'
import { BrowserPageInteractionsService } from '@/features/page-interactions/services/browser-page-interactions-service'
import { RemoteMediaService } from '@/features/page-interactions/services/remote-media'
import { RecentlyUsedTagsStorage } from '@/features/page-interactions/storage/recently-used-tags-storage'
import { SignedObjectUploadStorage } from '@/features/page-interactions/storage/signed-object-upload-storage'
import { getFunctionsUrl } from '@/setup/database-client'

export function createPageInteractionsBackground(deps: BackgroundModuleDeps) {
    return new PageInteractionsBackground({
        ...deps,
        browser: new BrowserPageInteractionsService({
            browser: deps.webExtAPIs,
            getWindow: () => window,
        }),
        recentlyUsedTagsStorage: new RecentlyUsedTagsStorage(
            deps.webExtAPIs.storage.local,
        ),
        remoteMediaService: new RemoteMediaService({
            fetch: globalThis.fetch.bind(globalThis),
            functionsUrl: getFunctionsUrl(),
        }),
        signedObjectUploadStorage: new SignedObjectUploadStorage(
            globalThis.fetch.bind(globalThis),
        ),
    })
}

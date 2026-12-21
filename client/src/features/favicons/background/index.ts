import type { BackgroundModuleDeps } from '@/background-worker/common'
import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import {
    FaviconsBackgroundEvent,
    FaviconsBackgroundRemoteInterface,
    FaviconsBackgroundState,
} from './types'
import { bytesToDataUrl } from '@app/common/utils/blob-utils'

export interface FaviconsBackgroundDeps extends BackgroundModuleDeps {}

export class FaviconsBackground extends LogicWithRPC<
    FaviconsBackgroundDeps,
    FaviconsBackgroundState,
    FaviconsBackgroundEvent,
    FaviconsBackgroundRemoteInterface
> {
    remoteInterface: FaviconsBackgroundRemoteInterface = {
        getFaviconDataUrlForDomain: this.getFaviconDataUrlForDomain,
        events: this.events,
    }

    constructor(deps: FaviconsBackgroundDeps) {
        super({ deps, initialState: {} })
    }

    async getFaviconDataUrlForDomain(domain: string) {
        const result = await this.deps.services.cloudFunctions.fetchFavicon({
            domain,
        })
        if (result.status === 'success') {
            return bytesToDataUrl(result.data, result.mimeType)
        }
        return undefined
    }
}

import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type {
    BackgroundModuleDeps,
    BackgroundModuleRemoteInterface,
} from '@/background-worker/common'
import type { GlobalUIStorageInterface } from '../storage/types'
import type {
    GlobalUIBackgroundEvent,
    GlobalUIBackgroundRemoteInterface,
} from './types'
type GlobalUIBackgroundDeps = BackgroundModuleDeps & {
    globalUIStorage: GlobalUIStorageInterface
}

export interface GlobalUIBackgroundState {}

export class GlobalUIBackground extends LogicWithRPC<
    GlobalUIBackgroundDeps,
    GlobalUIBackgroundState,
    GlobalUIBackgroundEvent,
    GlobalUIBackgroundRemoteInterface &
        BackgroundModuleRemoteInterface<GlobalUIBackgroundEvent>
> {
    constructor(deps: GlobalUIBackgroundDeps) {
        super({ deps, initialState: {} })
        const storage = this.deps.globalUIStorage
        this.remoteInterface = {
            getSaveContentBulkImportProgressCache:
                storage.getSaveContentBulkImportProgressCache.bind(storage),
            setSaveContentBulkImportProgressCache:
                storage.setSaveContentBulkImportProgressCache.bind(storage),
            clearSaveContentBulkImportProgressCache:
                storage.clearSaveContentBulkImportProgressCache.bind(storage),
            getAskAiDebugPreference:
                storage.getAskAiDebugPreference.bind(storage),
            getUnsavedAnnotationSaves:
                storage.getUnsavedAnnotationSaves.bind(storage),
            setUnsavedAnnotationSaves:
                storage.setUnsavedAnnotationSaves.bind(storage),
            clearUnsavedAnnotationSaves:
                storage.clearUnsavedAnnotationSaves.bind(storage),
            events: this.events,
        }
    }

    remoteInterface: GlobalUIBackgroundRemoteInterface
}

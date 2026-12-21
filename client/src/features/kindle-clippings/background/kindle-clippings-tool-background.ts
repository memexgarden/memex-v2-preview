import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type { BackgroundModuleDeps } from '@/background-worker/common'
import type { KindleClippingsToolStorageInterface } from '../storage/kindle-clippings-tool-storage'
import type {
    KindleClippingsToolBackgroundEvent,
    KindleClippingsToolBackgroundRemoteInterface,
} from './types'

interface KindleClippingsToolBackgroundDeps extends BackgroundModuleDeps {
    kindleClippingsStorage: KindleClippingsToolStorageInterface
}

export class KindleClippingsToolBackground extends LogicWithRPC<
    KindleClippingsToolBackgroundDeps,
    Record<string, never>,
    KindleClippingsToolBackgroundEvent,
    KindleClippingsToolBackgroundRemoteInterface
> {
    remoteInterface: KindleClippingsToolBackgroundRemoteInterface = {
        getLastSuccessfulParseTime: () => this.getLastSuccessfulParseTime(),
        storeLastSuccessfulParseTime: (timestamp) =>
            this.storeLastSuccessfulParseTime(timestamp),
        getLastImportState: () => this.getLastImportState(),
        saveLastImportState: (state) => this.saveLastImportState(state),
        deleteLastImportState: () => this.deleteLastImportState(),
        getLastManualImportStartedAt: () => this.getLastManualImportStartedAt(),
        saveLastManualImportStartedAt: (startedAt) =>
            this.saveLastManualImportStartedAt(startedAt),
        events: this.events,
    }

    constructor(deps: KindleClippingsToolBackgroundDeps) {
        super({ deps, initialState: {} })
    }

    getLastSuccessfulParseTime = (): Promise<number | null> =>
        this.deps.kindleClippingsStorage.getLastSuccessfulParseTime()

    storeLastSuccessfulParseTime = (timestamp: number): Promise<void> =>
        this.deps.kindleClippingsStorage.storeLastSuccessfulParseTime(timestamp)

    getLastImportState = () =>
        this.deps.kindleClippingsStorage.getLastImportState()

    saveLastImportState = (
        state: Parameters<
            KindleClippingsToolStorageInterface['saveLastImportState']
        >[0],
    ) => this.deps.kindleClippingsStorage.saveLastImportState(state)

    deleteLastImportState = () =>
        this.deps.kindleClippingsStorage.deleteLastImportState()

    getLastManualImportStartedAt = () =>
        this.deps.kindleClippingsStorage.getLastManualImportStartedAt()

    saveLastManualImportStartedAt = (startedAt: number) =>
        this.deps.kindleClippingsStorage.saveLastManualImportStartedAt(
            startedAt,
        )
}

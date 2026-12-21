import type {
    MediaTranscriptionRunnerServiceInterface,
    MediaTranscriptionRunnerTriggerInput,
    SaveContentBulkImportRunnerServiceInterface,
    SaveContentBulkImportRunnerTriggerInput,
} from './index'

export class TestSaveContentBulkImportRunnerService implements SaveContentBulkImportRunnerServiceInterface {
    readonly triggers: SaveContentBulkImportRunnerTriggerInput[] = []

    async trigger(
        input: SaveContentBulkImportRunnerTriggerInput = {},
    ): Promise<void> {
        this.triggers.push(input)
    }
}

export class TestMediaTranscriptionRunnerService implements MediaTranscriptionRunnerServiceInterface {
    readonly triggers: MediaTranscriptionRunnerTriggerInput[] = []

    async trigger(
        input: MediaTranscriptionRunnerTriggerInput = {},
    ): Promise<void> {
        this.triggers.push(input)
    }
}

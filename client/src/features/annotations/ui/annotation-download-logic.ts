import { Logic } from '@app/common/features/core/logic/logic'
import type { BrowserFileServiceInterface } from '../../../services/browser-file'

type AnnotationDownloadLogicDependencies = {
    browserFileService: BrowserFileServiceInterface
}

export class AnnotationDownloadLogic extends Logic<
    AnnotationDownloadLogicDependencies,
    Record<string, never>
> {
    constructor(deps: AnnotationDownloadLogicDependencies) {
        super({ deps, initialState: {} })
    }

    downloadFile(params: {
        content: string
        type: string
        filename: string
    }): void {
        const blob = new Blob([params.content], { type: params.type })
        const objectUrl = this.deps.browserFileService.createObjectUrl(blob)

        this.deps.browserFileService.triggerDownload({
            objectUrl,
            filename: params.filename,
            hidden: true,
        })
        this.deps.browserFileService.revokeObjectUrl(objectUrl)
    }
}

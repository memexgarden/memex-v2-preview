import type { BrowserFileServiceInterface } from '@/services/browser-file'
import type { KindleClippingsToolLandingLogicDependencies } from './kindle-clippings-tool-landing-logic'

export function createKindleClippingsToolLandingLogicDependencies({
    browserFile,
    ...dependencies
}: Pick<KindleClippingsToolLandingLogicDependencies, 'uiCapabilities'> &
    Partial<
        Pick<
            KindleClippingsToolLandingLogicDependencies,
            'persistence' | 'imageSupport' | 'persistImportState'
        >
    > & {
        browserFile: Pick<
            BrowserFileServiceInterface,
            'createObjectUrl' | 'triggerDownload' | 'revokeObjectUrl'
        >
    }): KindleClippingsToolLandingLogicDependencies {
    return {
        ...dependencies,
        downloadText: ({ text, filename, contentType }) => {
            const objectUrl = browserFile.createObjectUrl(
                new Blob([text], { type: contentType }),
            )
            browserFile.triggerDownload({ objectUrl, filename, detached: true })
            browserFile.revokeObjectUrl(objectUrl)
        },
    }
}

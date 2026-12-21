import type { KindleClippingBookMetadata } from '@app/common/features/kindle-clippings/types'
import type { KindleImportBackgroundRemoteInterface } from '@/features/kindle-import/background/types'
import type { KindleClippingsToolBackgroundRemoteInterface } from '@/features/kindle-clippings/background/types'
import type { ImageSupportBackgroundRemoteInterface } from '@/features/image-support/background/types'
import type { ExtUICapabilities } from '@/ui-scripts/ui-capabilities'
import {
    createKindleClippingBookEnricher,
    createKindleClippingsToolLandingLogicDependencies,
    type KindleClippingsToolLandingLogicDependencies,
} from '@/features/kindle-clippings/ui/kindle-clippings-tool-landing-logic'

export function createWebsiteKindleClippingsToolLandingLogicDependencies(dependencies: {
    kindleImport: Pick<
        KindleImportBackgroundRemoteInterface,
        'enrichClippingBookMetadata'
    >
    persistence: KindleClippingsToolBackgroundRemoteInterface
    imageSupport: Pick<ImageSupportBackgroundRemoteInterface, 'fetchImage'>
    uiCapabilities: ExtUICapabilities
    browserFile: Parameters<
        typeof createKindleClippingsToolLandingLogicDependencies
    >[0]['browserFile']
}): KindleClippingsToolLandingLogicDependencies {
    const { kindleImport, ...landingDependencies } = dependencies
    return {
        ...createKindleClippingsToolLandingLogicDependencies(
            landingDependencies,
        ),
        enrichBooks: createKindleClippingBookEnricher(
            async (books): Promise<KindleClippingBookMetadata[]> =>
                (
                    await kindleImport.enrichClippingBookMetadata({
                        books,
                    })
                ).books,
        ),
    }
}

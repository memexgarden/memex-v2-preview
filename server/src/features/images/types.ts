import type {
    PrepareImageUploadInput,
    PrepareImageUploadOutput,
    UploadImageInput,
    UploadImageOutput,
} from '@app/common/features/images/functions/types'
import type { BackendServicesModules } from '../../services/types'
import type { ImageRenderProfileId } from '../../utils/image-url'
import type { FunctionHandlerDeps } from '../../functions/types'

export interface FetchImageProxyInput {
    url: string
}

export interface FetchImageProxyOutput {
    bytesBase64: string
    mimeType: string
}

export interface ImageProxyWorkflow {
    execute(params: {
        input: FetchImageProxyInput
        getApiUrl: () => string
    }): Promise<FetchImageProxyOutput>
}

export interface PrepareImageUploadWorkflow {
    execute(params: {
        input: PrepareImageUploadInput
        userId: string
    }): Promise<PrepareImageUploadOutput>
}

export type UploadImageWorkflow = (
    input: UploadImageInput,
    deps: FunctionHandlerDeps,
) => Promise<UploadImageOutput>

export type ImageAnalysisInput = { mimeType: string; bytesBase64: string }

export type ImageAnalysisResult = {
    content: string
    usageMetadata: NonNullable<
        Awaited<
            ReturnType<BackendServicesModules['openRouter']['chat']>
        >['usage']
    >
}

export interface ImageAnalysisWorkflow {
    analyzeImage(input: ImageAnalysisInput): Promise<ImageAnalysisResult>
    analyzeRemoteImageForIndexing(params: {
        sourceUrl: string
    }): Promise<string | undefined>
    analyzeTransformedStorageImage(params: {
        path: string
        profile?: ImageRenderProfileId
    }): Promise<string | undefined>
    downloadTransformedStorageImage(params: {
        path: string
        profile?: ImageRenderProfileId
    }): Promise<ImageAnalysisInput>
}

import type {
    CloudFunctionServiceInterface,
    InternalCallCloudFunctionOptions,
} from '../../services/cloud-function-service'

export async function callInternalCloudFunction<Output = unknown>(
    service: CloudFunctionServiceInterface,
    options: InternalCallCloudFunctionOptions,
): Promise<Output> {
    return service.callInternal<Output>(options)
}

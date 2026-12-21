export type NativeSaveContentEntityRequestBody = {
    data: {
        url: string
    }
    responseMode: 'receipt'
}

export type NativeSaveImageUrlRequestBody = {
    data: {
        url: string
    }
    waitForFetch: true
}

export function buildNativeSaveContentEntityRequestBody(
    url: string,
): NativeSaveContentEntityRequestBody {
    return {
        data: { url },
        responseMode: 'receipt',
    }
}

export function buildNativeSaveImageUrlRequestBody(
    url: string,
): NativeSaveImageUrlRequestBody {
    return {
        data: { url },
        waitForFetch: true,
    }
}

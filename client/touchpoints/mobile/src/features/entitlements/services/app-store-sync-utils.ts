export interface AppStoreSyncModuleShape {
    sync(): Promise<void>
}

export async function syncAppStoreIfAvailableWithParams(params: {
    platform: string
    module?: AppStoreSyncModuleShape
}): Promise<void> {
    if (params.platform !== 'ios') {
        return
    }

    if (typeof params.module?.sync !== 'function') {
        throw new Error('App Store sync module unavailable')
    }

    await params.module.sync()
}

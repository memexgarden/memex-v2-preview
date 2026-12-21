import type { BackgroundModuleDeps } from '@/background-worker/common'

export async function createImageSupportBackground(deps: BackgroundModuleDeps) {
    const [{ ImageSupportBackground }, { ImageHttpService }] =
        await Promise.all([
            import('@/features/image-support/background/image-support-background'),
            import('@/features/image-support/services/image-http-service'),
        ])
    const imageHttp = new ImageHttpService({
        fetch: globalThis.fetch.bind(globalThis),
        runtimeConfig: deps.services.runtimeConfig,
        getSession: async () => {
            const user = await deps.services.auth.getCurrentUser()
            if (!user) {
                return null
            }
            const { accessToken } = await deps.services.auth.refreshIdToken()
            return { userId: user.uid, accessToken }
        },
    })

    return new ImageSupportBackground({
        ...deps,
        services: { ...deps.services, imageHttp },
    })
}

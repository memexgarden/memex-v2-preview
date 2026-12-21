import { generateFeaturebaseJWT } from '../utils/create-new-user'
import type { WrapperDeps, WrapperOptions } from '@shared/wrapper.ts'

export async function generateFeaturebaseJWTToken(
    _payload: unknown,
    deps: WrapperDeps,
): Promise<{ featurebaseJwtToken: string }> {
    const { userId, storage } = deps

    if (!userId) {
        throw new Error('Unauthorized')
    }

    const user = await storage.user.getUser(userId)
    if (!user) {
        throw new Error('User not found')
    }

    const featurebaseJwtToken = generateFeaturebaseJWT(
        userId,
        user.email,
        user.name ?? '',
        user.picture ?? null,
    )

    await storage.user.updateUser(userId, {
        featurebaseJwtToken,
    })

    return {
        featurebaseJwtToken,
    }
}

export const generateFeaturebaseJWTOptions: WrapperOptions = {
    requiresAuth: true,
    cors: {
        allowedOrigins: ['*'],
        allowCredentials: false,
    },
}

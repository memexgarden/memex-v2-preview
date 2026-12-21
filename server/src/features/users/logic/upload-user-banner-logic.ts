import type {
    UploadUserBannerInput,
    UploadUserBannerOutput,
} from '@app/common/features/users/cloud-functions/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendStorageModules } from '../../../storage/types'
import { UserBannerPlugin } from './user-banner-plugin'

type UploadUserBannerDeps = {
    storage: Pick<BackendStorageModules, 'users'>
}

export class UploadUserBannerLogic extends Logic<
    UploadUserBannerDeps,
    Record<string, never>,
    never,
    { banner: UserBannerPlugin }
> {
    constructor(deps: UploadUserBannerDeps) {
        super({
            deps,
            initialState: {},
            plugins: {
                banner: ({ storage }) =>
                    new UserBannerPlugin({ storage: storage.users }),
            },
        })
    }

    async execute({
        input,
        userId,
    }: {
        input: UploadUserBannerInput
        userId: string | null
    }): Promise<UploadUserBannerOutput> {
        if (!userId) {
            throw new Error('User must be authenticated')
        }

        if (!input.bytesBase64 || input.bytesBase64.length === 0) {
            throw new Error('Banner image bytes are empty')
        }

        const buffer = Buffer.from(input.bytesBase64, 'base64')
        if (buffer.length === 0) {
            throw new Error('Banner image bytes are empty')
        }

        return this.plugins.banner.upload({
            userId,
            bytes: buffer,
            mimeType: input.mimeType,
        })
    }
}

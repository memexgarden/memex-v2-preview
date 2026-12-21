import type {
    NativeShareRequest,
    NativeShareResult,
    NativeShareServiceInterface,
} from './types'

export interface NativeShareModule {
    dismissedAction: string
    share(
        content: {
            title?: string
            message: string
            url?: string
        },
        options?: { dialogTitle?: string },
    ): Promise<{ action: string; activityType?: string | null }>
}

export interface NativeShareServiceDependencies {
    platform: 'ios' | 'android'
    share: NativeShareModule
}

export class NativeShareService implements NativeShareServiceInterface {
    constructor(private readonly deps: NativeShareServiceDependencies) {}

    async share(request: NativeShareRequest): Promise<NativeShareResult> {
        const content = request.url
            ? {
                  title: request.title,
                  message: request.text ?? request.url,
                  url: request.url,
              }
            : {
                  title: request.title,
                  message: request.text ?? request.title ?? '',
              }
        const result = await this.deps.share.share(
            content,
            this.deps.platform === 'android' && request.title
                ? { dialogTitle: request.title }
                : undefined,
        )
        return {
            status:
                result.action === this.deps.share.dismissedAction
                    ? 'dismissed'
                    : 'shared',
            activityType: result.activityType ?? undefined,
        }
    }
}

import { Logic } from '@app/common/features/core/logic/logic'
export * from '../../utils/youtube-tool-url'

import type { TaskState } from '@app/common/features/core/logic/logic'
import type { YoutubeToolMode } from '../../types'
import {
    buildYoutubeToolViewerUrl,
    normalizeYoutubeToolUrl,
} from '../../utils/youtube-tool-url'

export interface YoutubeToolLandingLogicDependencies {
    mode: YoutubeToolMode
    window: Window
}

export interface YoutubeToolLandingLogicState {
    value: string
    error: string | null
    sessionState: TaskState
    sessionError: string | null
}

export class YoutubeToolLandingLogic extends Logic<
    { initialInputs: YoutubeToolLandingLogicDependencies },
    YoutubeToolLandingLogicState
> {
    private redirectedUrl: string | null = null

    constructor(deps: { initialInputs: YoutubeToolLandingLogicDependencies }) {
        super({
            deps,

            initialState: {
                value: '',
                error: null,
                sessionState: 'pristine',
                sessionError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        await this.executeTask('session', async () => {
            try {
                const { setupWebPlatformContext } =
                    await import('../../../../../web-platform-setup')
                const context = await setupWebPlatformContext({
                    disableExtensionAuthSync: true,
                })
                await context.bgModules.auth.ensureAnonymousUser()
            } catch (error) {
                console.warn(
                    'Failed to initialize anonymous tool session',
                    error,
                )
                throw error
            }
        })
    }

    setValue = (value: string): void => {
        this.setState({ value, ...(this.state.error ? { error: null } : {}) })
        const normalizedUrl = normalizeYoutubeToolUrl(value)
        if (normalizedUrl) {
            this.openViewer(normalizedUrl)
        }
    }

    submit = (): void => {
        const normalizedUrl = normalizeYoutubeToolUrl(this.state.value)
        if (!normalizedUrl) {
            this.setState({ error: 'Paste a valid YouTube video URL.' })
            return
        }
        this.openViewer(normalizedUrl)
    }

    private openViewer(url: string): void {
        if (this.redirectedUrl === url) {
            return
        }
        this.redirectedUrl = url
        this.setState({ error: null })
        this.currentInputs.window.location.href = buildYoutubeToolViewerUrl({
            url,
            mode: this.currentInputs.mode,
            search: this.currentInputs.window.location.search,
        })
    }
}

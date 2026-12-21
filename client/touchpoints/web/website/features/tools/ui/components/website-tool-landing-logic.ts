import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { getPreservedMobileViewerSearch } from '@/utils/open-in-viewer'
import {
    buildSharedExternalUrlPath,
    buildSharedReadPath,
} from '@app/common/features/sharing/shared-link-url'

export function normalizeWebsiteToolUrl(value: string): string | null {
    const trimmedValue = value.trim()
    if (!trimmedValue) {
        return null
    }

    const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmedValue)
    if (hasScheme && !/^https?:\/\//i.test(trimmedValue)) {
        return null
    }

    const valueWithProtocol = hasScheme
        ? trimmedValue
        : `https://${trimmedValue}`
    try {
        const parsedUrl = new URL(valueWithProtocol)
        const isSupportedProtocol =
            parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:'
        return isSupportedProtocol && parsedUrl.hostname.length > 0
            ? parsedUrl.toString()
            : null
    } catch {
        return null
    }
}

export function buildWebsiteToolViewerUrl(input: {
    url: string
    search?: string
}): string {
    const preservedSearch = getPreservedMobileViewerSearch(input.search ?? '')
    const params = new URLSearchParams(preservedSearch)
    const path = buildSharedExternalUrlPath({ url: input.url, mode: 'notes' })
    const queryString = params.toString().replace(/\+/g, '%20')
    return `${path}${queryString ? `?${queryString}` : ''}`
}

export interface WebsiteToolLandingLogicDependencies {
    window: Window
}

export interface WebsiteToolLandingLogicState {
    value: string
    error: string | null
    sessionState: TaskState
    sessionError: string | null
    isAutoOpening: boolean
}

export class WebsiteToolLandingLogic extends Logic<
    { initialInputs: WebsiteToolLandingLogicDependencies },
    WebsiteToolLandingLogicState
> {
    private redirectedUrl: string | null = null

    constructor(deps: { initialInputs: WebsiteToolLandingLogicDependencies }) {
        super({
            deps,

            initialState: {
                value: '',
                error: null,
                isAutoOpening: false,
                sessionState: 'pristine',
                sessionError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        const autoOpenUrl = normalizeWebsiteToolUrl(
            new URLSearchParams(this.currentInputs.window.location.search).get(
                'openUrl',
            ) ?? '',
        )
        this.setState({ isAutoOpening: autoOpenUrl != null })

        await this.executeTask('session', async () => {
            try {
                const { setupWebPlatformContext } =
                    await import('../../../../../web-platform-setup')
                const context = await setupWebPlatformContext({
                    disableExtensionAuthSync: true,
                })
                await context.bgModules.auth.ensureAnonymousUser()
                if (!autoOpenUrl) {
                    return
                }

                const savedEntity =
                    await context.bgModules.pageInteractions.saveContentEntity({
                        data: { url: autoOpenUrl, title: autoOpenUrl },
                    })
                if (this.signal.aborted) return
                const libraryEntryId =
                    await context.bgModules.pageInteractions.getCurrentUserLibraryEntryIdForContentId(
                        { contentEntityId: savedEntity.id },
                    )
                if (!this.signal.aborted) {
                    this.currentInputs.window.location.href =
                        buildSharedReadPath({
                            contentId: libraryEntryId ?? savedEntity.id,
                        })
                }
            } catch (error) {
                console.warn(
                    'Failed to initialize anonymous website tool session',
                    error,
                )
                if (!this.signal.aborted && autoOpenUrl) {
                    this.setState({
                        isAutoOpening: false,
                        error: 'Unable to initialize the reader. Please try again.',
                    })
                }
                throw new Error(
                    'Unable to initialize the reader. Please try again.',
                )
            }
        })
    }

    setValue = (value: string): void => {
        this.setState({ value, ...(this.state.error ? { error: null } : {}) })
    }

    submit = (): void => {
        const normalizedUrl = normalizeWebsiteToolUrl(this.state.value)
        if (!normalizedUrl) {
            this.setState({ error: 'Paste a valid public website URL.' })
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
        this.currentInputs.window.location.href = buildWebsiteToolViewerUrl({
            url,
            search: this.currentInputs.window.location.search,
        })
    }
}

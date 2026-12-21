import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type { BackgroundModuleDeps } from '@/background-worker/common'
import type {
    SubstackImportBackgroundEvent,
    SubstackImportBackgroundRemoteInterface,
    SubstackImportBackgroundState,
    SubstackImportInput,
} from './types'
import type {
    SubstackBrowserParser,
    SubstackPostArtifact,
} from '@/features/substack2markdown/types'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type {
    SubstackImportBrowserServiceInterface,
    SubstackImportHttpServiceInterface,
} from '../services/types'

export interface SubstackImportBackgroundDeps extends Pick<
    BackgroundModuleDeps,
    'services'
> {
    browserService: SubstackImportBrowserServiceInterface
    httpService: SubstackImportHttpServiceInterface
    loadParser(): Promise<SubstackBrowserParser>
}

function initialCounts(): SubstackImportBackgroundState['counts'] {
    return {
        discovered: 0,
        attempted: 0,
        imported: 0,
        skipped: 0,
        failed: 0,
    }
}

function parsePublishedAt(value?: string): number | undefined {
    if (!value) return undefined
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : undefined
}

function normalizeErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function extensionOriginPattern(url: string): string {
    const parsed = new URL(url)
    return `${parsed.origin}/*`
}

export class SubstackImportBackground extends LogicWithRPC<
    SubstackImportBackgroundDeps,
    SubstackImportBackgroundState,
    SubstackImportBackgroundEvent,
    SubstackImportBackgroundRemoteInterface
> {
    remoteInterface: SubstackImportBackgroundRemoteInterface = {
        events: this.events,
        getStatus: () => this.getStatus(),
        importFromUrl: (input) => this.importFromUrl(input),
    }

    constructor(deps: SubstackImportBackgroundDeps) {
        super({
            deps,
            initialState: {
                status: 'pristine',
                counts: initialCounts(),
                lastError: null,
                currentUrl: null,
                currentTitle: null,
                lastSuccessfulSyncAt: null,
            },
        })
    }

    async getStatus(): Promise<SubstackImportBackgroundState> {
        return this.state
    }

    private setupRuntimeMessageListeners(): void {
        const unsubscribe = this.deps.browserService.listenForStartImport(
            (message, sendResponse) => {
                void this.importFromUrl({
                    url: String(message.url ?? ''),
                    mode: message.mode,
                    limit:
                        typeof message.limit === 'number'
                            ? message.limit
                            : undefined,
                    since:
                        typeof message.since === 'string'
                            ? message.since
                            : null,
                })
                    .then((state) =>
                        sendResponse({
                            status:
                                state.status === 'error' ? 'error' : 'success',
                            message: state.lastError ?? undefined,
                        }),
                    )
                    .catch((error) =>
                        sendResponse({
                            status: 'error',
                            message: normalizeErrorMessage(error),
                        }),
                    )
                return true
            },
        )
        this.registerCleanup(unsubscribe)
    }

    private setImportState(
        updates: Partial<SubstackImportBackgroundState>,
    ): void {
        this.setState({
            ...this.state,
            ...updates,
            counts: updates.counts ?? this.state.counts,
        })
        this.events.emitDetached({
            type: 'statusChanged',
            state: this.state,
        })
    }

    private async ensureHostPermission(url: string): Promise<void> {
        const origin = extensionOriginPattern(url)
        const hasPermission =
            await this.deps.browserService.hasHostPermission(origin)
        if (hasPermission) return

        const granted =
            await this.deps.browserService.requestHostPermission(origin)
        if (!granted) {
            throw new Error(`Substack import requires access to ${origin}`)
        }
    }

    // The parsers (cheerio, fast-xml-parser, marked, turndown) load on the
    // first import, so they stay out of the web app's first load.
    private async loadSubstack2Markdown(): Promise<SubstackBrowserParser> {
        try {
            return await this.deps.loadParser()
        } catch (error) {
            this.deps.services.errorHandling.captureError(error, {
                context: 'substack-import:load-substack2markdown',
                errorClass: 'red',
            })
            throw error
        }
    }

    private async saveArtifact(
        artifact: SubstackPostArtifact,
    ): Promise<ContentEntity> {
        const response = await this.deps.services.cloudFunctions.callFunction(
            'save-content-entity',
            {
                data: {
                    type: 'substack',
                    url: artifact.canonicalUrl,
                    title: artifact.title,
                    description: artifact.description,
                    author: artifact.author,
                    published_at: parsePublishedAt(artifact.publishedText),
                    html: artifact.cleanedHtml,
                },
            },
        )
        return response.entity
    }

    async importFromUrl(
        input: SubstackImportInput,
    ): Promise<SubstackImportBackgroundState> {
        if (this.state.status === 'running') {
            throw new Error('A Substack import is already running')
        }
        const url = input.url.trim()
        if (!url) {
            throw new Error('Substack URL is required')
        }

        this.setImportState({
            status: 'running',
            counts: initialCounts(),
            lastError: null,
            currentUrl: url,
            currentTitle: null,
        })

        try {
            const substack2markdown = await this.loadSubstack2Markdown()
            const publicationUrl = substack2markdown.getPublicationUrl(url)
            await this.ensureHostPermission(publicationUrl)
            const verification =
                await substack2markdown.verifySubstackPublication({
                    url: publicationUrl,
                    fetchImpl: (fetchUrl, init) =>
                        this.deps.httpService.fetchWithCredentials(
                            fetchUrl,
                            init,
                        ),
                    credentials: 'include',
                })
            if (!verification.ok) {
                throw new Error(
                    verification.reason ||
                        'This URL does not look like a Substack publication.',
                )
            }

            const mode =
                input.mode ??
                (substack2markdown.isPostUrl(url)
                    ? 'single-post'
                    : input.since
                      ? 'delta'
                      : 'backfill')
            const result = await substack2markdown.scrapeSubstackArtifacts({
                url,
                mode,
                since: input.since ?? null,
                limit: input.limit,
                fetchImpl: (fetchUrl, init) =>
                    this.deps.httpService.fetchWithCredentials(fetchUrl, init),
                credentials: 'include',
            })

            let lastSaveError: string | null = null
            let counts: SubstackImportBackgroundState['counts'] = {
                discovered: result.totalUrls,
                attempted: result.attempted,
                imported: 0,
                skipped: result.skipped.length,
                failed: 0,
            }

            for (const artifact of result.artifacts) {
                this.setImportState({
                    currentUrl: artifact.canonicalUrl,
                    currentTitle: artifact.title,
                    counts,
                })
                try {
                    await this.saveArtifact(artifact)
                    counts = {
                        ...counts,
                        imported: counts.imported + 1,
                    }
                } catch (error) {
                    this.deps.services.errorHandling.captureError(error, {
                        context: 'substack-import:save-artifact',
                        errorClass: 'yellow',
                    })
                    lastSaveError = normalizeErrorMessage(error)
                    counts = {
                        ...counts,
                        failed: counts.failed + 1,
                    }
                }
            }

            for (const skipped of result.skipped.filter(
                (item) => item.reason === 'premium_or_inaccessible',
            )) {
                const html = await this.deps.browserService
                    .extractHtmlFromPopup(skipped.url)
                    .catch(() => null)
                const artifact = html
                    ? substack2markdown.artifactFromHtml({
                          html,
                          url: skipped.url,
                      })
                    : null
                if (!artifact) continue
                try {
                    await this.saveArtifact(artifact)
                    counts = {
                        ...counts,
                        imported: counts.imported + 1,
                        skipped: Math.max(0, counts.skipped - 1),
                    }
                } catch (error) {
                    this.deps.services.errorHandling.captureError(error, {
                        context: 'substack-import:save-artifact',
                        errorClass: 'yellow',
                    })
                    lastSaveError = normalizeErrorMessage(error)
                    counts = {
                        ...counts,
                        failed: counts.failed + 1,
                    }
                }
            }

            if (lastSaveError !== null) {
                this.setImportState({
                    status: 'error',
                    counts,
                    lastError: `Failed to save ${counts.failed} Substack posts. Last error: ${lastSaveError}`,
                    currentUrl: null,
                    currentTitle: null,
                })
                return this.state
            }

            const lastSuccessfulSyncAt = new Date().toISOString()
            this.setImportState({
                status: 'success',
                counts,
                currentUrl: null,
                currentTitle: null,
                lastSuccessfulSyncAt,
            })
            return this.state
        } catch (error) {
            this.setImportState({
                status: 'error',
                lastError: normalizeErrorMessage(error),
                currentUrl: null,
                currentTitle: null,
            })
            return this.state
        }
    }

    protected async onInitialize(): Promise<void> {
        this.setupRuntimeMessageListeners()
    }
}

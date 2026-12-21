import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type {
    ChatGptComposerEvent,
    ChatGptComposerRemoteInterface,
    ComposerAttachment,
    ComposerReference,
    ComposerServiceInterface,
} from '../types'

export class ChatGptComposerBackground extends LogicWithRPC<
    { composerService?: ComposerServiceInterface },
    Record<string, never>,
    ChatGptComposerEvent,
    ChatGptComposerRemoteInterface
> {
    private pendingUpdate: Promise<void> = Promise.resolve()

    remoteInterface: ChatGptComposerRemoteInterface = {
        hasHostConnection: async () => !!this.deps.composerService,
        isAvailable: () => this.isAvailable(),
        addReference: (reference) => this.addReference(reference),
        events: this.events,
    }

    constructor(deps: { composerService?: ComposerServiceInterface }) {
        super({ deps, initialState: {} })
    }

    isAvailable(): Promise<boolean> {
        return this.deps.composerService
            ? this.deps.composerService
                  .getContext()
                  .then((context) => context.available)
            : Promise.resolve(false)
    }

    addReference(reference: ComposerReference): Promise<void> {
        const update = this.pendingUpdate.then(async () => {
            const service = this.deps.composerService
            if (!service) {
                throw new Error('The ChatGPT composer is unavailable.')
            }
            const context = await service.getContext()
            if (!context.available) {
                throw new Error(
                    'This host does not support composer attachments.',
                )
            }

            const source =
                reference.kind === 'search'
                    ? reference.sourceUrl
                    : reference.metadata.share_url
            if (typeof source !== 'string' || !source) {
                throw new Error('The Memex item has no source reference.')
            }
            const excerpts =
                reference.kind === 'search'
                    ? [reference.text]
                    : ['text', 'transcript', 'summary', 'description']
                          .map((key) => reference.metadata[key])
                          .filter(
                              (value): value is string =>
                                  typeof value === 'string' && !!value.trim(),
                          )
            const attachment: ComposerAttachment = {
                type: 'text',
                text: [
                    reference.title,
                    `Source: ${source}`,
                    ...(reference.kind === 'search'
                        ? []
                        : [`Memex content ID: ${reference.id}`]),
                    ...new Set(excerpts),
                ].join('\n\n'),
                _meta: {
                    'openai/title': reference.title,
                    'memex/contentId': reference.id,
                },
            }
            // Read the host's current selection so removed attachments stay removed.
            const content = context.content.filter(
                (item) => item._meta['memex/contentId'] !== reference.id,
            )
            await service.updateContext([...content, attachment])
        })
        // A failed operation is returned to its caller; later additions can still run.
        this.pendingUpdate = update.catch(() => {})
        return update
    }
}

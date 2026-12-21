import { Logic } from '@app/common/features/core/logic/logic'
import type { Content } from '@tiptap/core'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { MemexContentEntityResolver } from '../content-entity-resolver'
import { watchReferenceDisplaySources } from '../reference-display-sources'
import { createStaticDocument, type StaticDocument } from '../static-document'
import { convertEditorContentToRuntime } from '../t3-composer-content'

export type MemexStaticContentInputs = {
    content: Content
    context?: 'notes' | 'agent-chat'
    type: 'user' | 'assistant'
    referenceResolutionState?: 'loading' | 'settled'
    assetUserId?: string
    contentEntityResolver?: MemexContentEntityResolver
}

type MemexStaticContentDependencies = Pick<
    ExtUIContextType,
    'globalLogic' | 'services'
> & { initialInputs: MemexStaticContentInputs }

type MemexStaticContentState = {
    document: StaticDocument
}

type StaticContentRoot = { element: Element | null }

const buildStaticDocument = (
    deps: MemexStaticContentDependencies,
    inputs: MemexStaticContentInputs,
    root: StaticContentRoot,
): StaticDocument =>
    createStaticDocument(
        convertEditorContentToRuntime(
            inputs.context,
            inputs.content,
            inputs.type,
            deps.globalLogic,
            deps.services.runtimeConfig,
            inputs.referenceResolutionState,
            inputs.assetUserId,
            inputs.contentEntityResolver,
        ),
        () => root.element,
    )

/**
 * A Memex document shown without an editor. It converts the stored content
 * the way a read-only editor does, and converts it again when the content
 * changes or something its reference pills show changes.
 */
export class MemexStaticContentLogic extends Logic<
    MemexStaticContentDependencies,
    MemexStaticContentState
> {
    private readonly root: StaticContentRoot

    constructor(deps: MemexStaticContentDependencies) {
        const root: StaticContentRoot = { element: null }
        super({
            deps,
            initialState: {
                document: buildStaticDocument(deps, deps.initialInputs, root),
            },
        })
        this.root = root
    }

    protected async onInitialize(): Promise<void> {
        this.registerCleanup(
            watchReferenceDisplaySources({
                globalLogic: this.deps.globalLogic,
                getContent: () => this.currentInputs.content,
                isReadOnly: () => true,
                onChange: () => {
                    if (!this.signal.aborted) this.rebuildDocument()
                },
            }),
        )
    }

    protected onInputsChange(previous: MemexStaticContentInputs): void {
        const next = this.currentInputs
        if (
            previous.content !== next.content ||
            previous.context !== next.context ||
            previous.type !== next.type ||
            previous.referenceResolutionState !==
                next.referenceResolutionState ||
            previous.assetUserId !== next.assetUserId ||
            previous.contentEntityResolver !== next.contentEntityResolver
        ) {
            this.rebuildDocument()
        }
    }

    setRootElement = (element: Element | null): void => {
        this.root.element = element
    }

    private rebuildDocument(): void {
        this.setState({
            document: buildStaticDocument(
                this.deps,
                this.currentInputs,
                this.root,
            ),
        })
    }
}

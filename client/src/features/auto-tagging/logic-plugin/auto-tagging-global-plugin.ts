import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { AutoTaggingRuleEntity } from '@app/common/features/page-interactions/types'
import type { PageInteractionsBackgroundRemoteInterface } from '@/features/page-interactions/background/types'
import { LatestRequest } from '@/features/cancellation'
import { getAutoTaggingRules } from '../utils/get-auto-tagging-rules'

export interface AutoTaggingGlobalLogicPluginState {
    loadState: TaskState
    loadError: string | null
    rulesById: Record<string, AutoTaggingRuleEntity>
}

type AutoTaggingPageInteractions = Pick<
    PageInteractionsBackgroundRemoteInterface,
    | 'getAutoTaggingRules'
    | 'createAutoTaggingRule'
    | 'updateAutoTaggingRule'
    | 'deleteAutoTaggingRule'
>

export interface AutoTaggingGlobalLogicPluginDependencies {
    pageInteractions: AutoTaggingPageInteractions
}

function isExpectedLoggedOutLoadError(error: unknown): boolean {
    if (!(error instanceof Error)) {
        return false
    }

    return (
        error.message.includes('User is not authenticated') ||
        error.message.includes('Authentication required') ||
        error.message.includes('User ID is required')
    )
}

export class AutoTaggingGlobalPlugin extends LogicPlugin<
    AutoTaggingGlobalLogicPluginDependencies,
    AutoTaggingGlobalLogicPluginState
> {
    private loadRequestOwnerSignal = this.signal
    private loadRequest = new LatestRequest(this.loadRequestOwnerSignal)
    private loadRulesPromise: Promise<AutoTaggingRuleEntity[]> | null = null

    applyViewerBridgeSnapshot(
        update: Partial<AutoTaggingGlobalLogicPluginState>,
    ): void {
        this.setState(update)
    }

    constructor(
        private readonly dependencies: AutoTaggingGlobalLogicPluginDependencies,
    ) {
        super({
            deps: dependencies,
            initialState: {
                loadState: 'pristine',
                loadError: null,
                rulesById: {},
            },
        })
    }

    get rules(): AutoTaggingRuleEntity[] {
        return getAutoTaggingRules(this.state)
    }

    protected async onInitialize(): Promise<void> {
        if (this.loadRequestOwnerSignal !== this.signal) {
            this.loadRequestOwnerSignal = this.signal
            this.loadRequest = new LatestRequest(this.loadRequestOwnerSignal)
            this.loadRulesPromise = null
        }
    }

    loadRulesIntoCache = async (
        options: { force?: boolean } = {},
    ): Promise<AutoTaggingRuleEntity[]> => {
        if (!options.force) {
            if (this.state?.loadState === 'success') {
                return this.rules
            }
            if (this.loadRulesPromise) {
                return this.loadRulesPromise
            }
        }

        const signal = this.loadRequest.start()
        const loadPromise: Promise<AutoTaggingRuleEntity[]> = (async () => {
            this.setState({ loadState: 'running', loadError: null })
            try {
                const rules =
                    await this.dependencies.pageInteractions.getAutoTaggingRules()
                if (signal.aborted) return rules
                this.setState({
                    loadState: 'success',
                    loadError: null,
                    rulesById: Object.fromEntries(
                        rules.map((rule) => [rule.id, rule]),
                    ),
                })
                return rules
            } catch (error) {
                if (isExpectedLoggedOutLoadError(error)) {
                    if (!signal.aborted) {
                        this.setState({
                            loadState: 'pristine',
                            loadError: null,
                            rulesById: {},
                        })
                    }
                    return []
                }
                if (signal.aborted) throw error
                this.setState({
                    loadState: 'error',
                    loadError:
                        error instanceof Error ? error.message : String(error),
                })
                throw error
            }
        })().finally(() => {
            if (this.loadRulesPromise === loadPromise) {
                this.loadRulesPromise = null
            }
        })

        this.loadRulesPromise = loadPromise
        return loadPromise
    }

    createRule = async (data: {
        tag_id?: string
        add_tag_ids?: string[]
        enabled?: boolean
        text_queries?: string[]
        ai_prompt?: string | null
        content_types?: AutoTaggingRuleEntity['content_types']
        condition_expression?: AutoTaggingRuleEntity['condition_expression']
    }): Promise<string> => {
        const result =
            await this.dependencies.pageInteractions.createAutoTaggingRule({
                data,
            })
        await this.loadRulesIntoCache({ force: true })
        return result.ruleId
    }

    updateRule = async (
        ruleId: string,
        data: Partial<
            Pick<
                AutoTaggingRuleEntity,
                | 'tag_id'
                | 'add_tag_ids'
                | 'enabled'
                | 'text_queries'
                | 'ai_prompt'
                | 'content_types'
                | 'condition_expression'
            >
        >,
    ): Promise<void> => {
        await this.dependencies.pageInteractions.updateAutoTaggingRule({
            ruleId,
            data,
        })
        await this.loadRulesIntoCache({ force: true })
    }

    deleteRule = async (ruleId: string): Promise<void> => {
        await this.dependencies.pageInteractions.deleteAutoTaggingRule({
            ruleId,
        })
        await this.loadRulesIntoCache({ force: true })
    }
}

import { Logic } from '@app/common/features/core/logic/logic'
import type {
    AIChatModelSpeed,
    AIChatSelectedModel,
} from '@app/common/features/ai-chat/types'
import {
    AI_THINKING_LEVEL_OPTIONS,
    type AIThinkingLevel,
} from '@app/common/features/prompt-templates/storage/types'
import { parseProviderRuntimeModelSelectionValue } from '@app/common/features/ai-runtime/model-selection'
import { formatAIChatModelNameWithoutProviderPrefix } from '../utils/model-provider-display'
import type { AIChatModelSelectorDropdownProps } from './model-controls'
import {
    AI_CHAT_MODEL_PICKER_FAVORITES_ID,
    parseModelSelectionValue,
} from './model-selection'

/** The rail entry whose list is priced and can be sorted. */
export const OPENROUTER_RAIL_ID = 'openrouter'

export type OpenRouterModelSort =
    | 'input-price'
    | 'output-price'
    | 'name'
    | 'provider'

export const OPENROUTER_MODEL_SORT_OPTIONS: Array<{
    value: OpenRouterModelSort
    label: string
}> = [
    { value: 'input-price', label: 'Input price (low-high)' },
    { value: 'output-price', label: 'Output price (low-high)' },
    { value: 'name', label: 'Name (A-Z)' },
    { value: 'provider', label: 'Provider (A-Z)' },
]

/** A price per million tokens, formatted as the old model overlay did. */
export const formatPricePerMillion = (value: number): string => {
    if (value === 0) return '$0'
    if (value < 0.01) return `$${value.toFixed(4)}`
    return `$${value.toFixed(2)}`
}

const getModelVendor = (model: AIChatSelectedModel): string =>
    parseProviderRuntimeModelSelectionValue(model.id)?.modelId.split('/')[0] ??
    ''

const getModelSortName = (model: AIChatSelectedModel): string =>
    formatAIChatModelNameWithoutProviderPrefix(model.name?.trim() || model.id)

const compareByName = (a: AIChatSelectedModel, b: AIChatSelectedModel) =>
    getModelSortName(a).localeCompare(getModelSortName(b))

const comparePrices =
    (key: 'inputPricePerMillion' | 'outputPricePerMillion') =>
    (a: AIChatSelectedModel, b: AIChatSelectedModel) =>
        (a[key] ?? Number.POSITIVE_INFINITY) -
            (b[key] ?? Number.POSITIVE_INFINITY) || compareByName(a, b)

const compareByProvider = (a: AIChatSelectedModel, b: AIChatSelectedModel) =>
    getModelVendor(a).localeCompare(getModelVendor(b)) || compareByName(a, b)

const OPENROUTER_SORT_COMPARATORS: Record<
    OpenRouterModelSort,
    (a: AIChatSelectedModel, b: AIChatSelectedModel) => number
> = {
    'input-price': comparePrices('inputPricePerMillion'),
    'output-price': comparePrices('outputPricePerMillion'),
    name: compareByName,
    provider: compareByProvider,
}

const MODEL_SELECTOR_MOBILE_SHEET_MEDIA_QUERY =
    '(max-width: 639px), (pointer: coarse)'

/**
 * The levels a model without a reasoning list offers: every level, whether
 * or not the model is known to think (OpenRouter maps an effort the model
 * lacks to its nearest one).
 */
const DEFAULT_THINKING_LEVELS: AIThinkingLevel[] =
    AI_THINKING_LEVEL_OPTIONS.map(({ value }) => value)

const isMacPlatform = (platform: string) =>
    /Mac|iPhone|iPad|iPod/.test(platform)

/** Favourites from the first to the ninth get Alt+1 to Alt+9. */
export const FAVORITE_MODEL_HOTKEY_COUNT = 9

/**
 * The favourite index of an Alt+1 to Alt+9 key press, or null. Reads the
 * physical key, since Option+digit types a symbol on a Mac.
 */
export function getFavoriteModelHotkeyIndex(event: {
    altKey: boolean
    metaKey: boolean
    ctrlKey: boolean
    shiftKey: boolean
    code: string
}): number | null {
    if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) {
        return null
    }
    const match = /^(?:Digit|Numpad)([1-9])$/.exec(event.code)
    return match ? Number(match[1]) - 1 : null
}

type MediaQueryWindow = Pick<Window, 'matchMedia'>

export interface AIChatModelSelectorDropdownLogicDependencies {
    props: AIChatModelSelectorDropdownProps
    window: MediaQueryWindow | null
}

export interface AIChatModelSelectorDropdownLogicState {
    query: string
    /** The rail entry whose models the list shows: favourites or a provider. */
    activeRailId: string
    shouldUseMobileSheet: boolean
    /** The OpenRouter list's order; null keeps the catalog order. */
    openRouterSort: OpenRouterModelSort | null
    isSortMenuOpen: boolean
    sortButtonElement: HTMLElement | null
    /** The keyboard-highlighted model row, which Mod+D stars. */
    highlightedModelId: string | null
    /** `⌥` on Apple platforms, `Alt+` elsewhere, for the favourite hints. */
    altKeyLabel: string
    /** `⌘` on Apple platforms, `Ctrl+` elsewhere, for the star shortcut. */
    modKeyLabel: string
}

export type AIChatModelSelectorDropdownLogicIdentityDependencies = Record<
    never,
    never
>
export type AIChatModelSelectorDropdownLogicProps =
    AIChatModelSelectorDropdownLogicDependencies

export interface AIChatModelPickerView {
    listModels: AIChatSelectedModel[]
    selectedModel: AIChatSelectedModel | undefined
    thinkingLevels: AIThinkingLevel[]
    supportsFastMode: boolean
    activeWarning: string | null
    /** The OpenRouter rail asks for a key instead of listing models. */
    showsOpenRouterKeyField: boolean
}

export class AIChatModelSelectorDropdownLogic extends Logic<
    AIChatModelSelectorDropdownLogicIdentityDependencies & {
        initialInputs: AIChatModelSelectorDropdownLogicProps
    },
    AIChatModelSelectorDropdownLogicState
> {
    private mediaQuery: MediaQueryList | null = null

    constructor(
        deps: AIChatModelSelectorDropdownLogicIdentityDependencies & {
            initialInputs: AIChatModelSelectorDropdownLogicProps
        },
    ) {
        const { props, window } = deps.initialInputs
        super({
            deps,
            initialState: {
                query: '',
                activeRailId: getInitialRailId(props),
                shouldUseMobileSheet:
                    window?.matchMedia(MODEL_SELECTOR_MOBILE_SHEET_MEDIA_QUERY)
                        .matches ?? false,
                openRouterSort: null,
                isSortMenuOpen: false,
                sortButtonElement: null,
                highlightedModelId: null,
                altKeyLabel: isMacPlatform(globalThis.navigator?.platform ?? '')
                    ? '⌥'
                    : 'Alt+',
                modKeyLabel: isMacPlatform(globalThis.navigator?.platform ?? '')
                    ? '⌘'
                    : 'Ctrl+',
            },
        })
    }

    setHighlightedModel = (model: AIChatSelectedModel | undefined): void => {
        this.setState({ highlightedModelId: model?.id ?? null })
    }

    protected async onInitialize(): Promise<void> {
        if (this.mediaQuery != null || this.currentInputs.window == null) {
            return
        }

        this.mediaQuery = this.currentInputs.window.matchMedia(
            MODEL_SELECTOR_MOBILE_SHEET_MEDIA_QUERY,
        )
        this.updateMobileSheetPreference()
        this.mediaQuery.addEventListener(
            'change',
            this.updateMobileSheetPreference,
            { signal: this.signal },
        )
    }

    protected async onCleanup(): Promise<void> {
        this.mediaQuery?.removeEventListener(
            'change',
            this.updateMobileSheetPreference,
        )
        this.mediaQuery = null
    }

    setActiveRail = (activeRailId: unknown): void => {
        if (typeof activeRailId !== 'string') return
        this.setState({ activeRailId, query: '' })
    }

    setOpenRouterSort = (value: unknown): void => {
        const sort = OPENROUTER_MODEL_SORT_OPTIONS.find(
            (option) => option.value === value,
        )?.value
        if (sort) this.setState({ openRouterSort: sort, isSortMenuOpen: false })
    }

    setSortButtonElement = (sortButtonElement: HTMLElement | null): void => {
        if (sortButtonElement !== this.state.sortButtonElement) {
            this.setState({ sortButtonElement })
        }
    }

    toggleSortMenu = (): void => {
        this.setState({ isSortMenuOpen: !this.state.isSortMenuOpen })
    }

    closeSortMenu = (): void => {
        this.setState({ isSortMenuOpen: false })
    }

    handleOpenRouterKeyKeyDown = (
        event: React.KeyboardEvent<HTMLInputElement>,
    ): void => {
        event.stopPropagation()
        if (event.defaultPrevented || event.nativeEvent.isComposing) return
        if (event.key === 'Enter') {
            this.currentInputs.props.openRouterKey?.onSave()
        }
    }

    setQuery = (query: string, details: { reason: string }): void => {
        if (details.reason === 'item-press') return
        this.setState({ query })
    }

    selectModel = (modelValue: string): void => {
        const { props } = this.currentInputs
        props.onClose()
        props.onSelectedModelChange(modelValue)
    }

    /** The star button in a model row: toggles it without picking the row. */
    handleFavoriteClick = (
        event: { preventDefault: () => void; stopPropagation: () => void },
        modelValue: string,
    ): void => {
        event.preventDefault()
        event.stopPropagation()
        this.currentInputs.props.onToggleFavoriteModel?.(modelValue)
    }

    selectThinkingLevel = (values: unknown[]): void => {
        const level = values[0]
        if (
            typeof level === 'string' &&
            AI_THINKING_LEVEL_OPTIONS.some((option) => option.value === level)
        ) {
            this.currentInputs.props.onSelectedThinkingLevelChange?.(
                level as AIThinkingLevel,
            )
        }
    }

    selectSpeed = (speed: AIChatModelSpeed): void => {
        this.currentInputs.props.onSelectedSpeedChange?.(speed)
    }

    refreshModels = (): void => {
        void this.currentInputs.props.onRefreshModels?.(this.state.activeRailId)
    }

    reconnectProvider = (): void => {
        const { props } = this.currentInputs
        props.onClose()
        props.onReconnectProvider?.(this.state.activeRailId)
    }

    requestModelAccessSetup = (): void => {
        const { props } = this.currentInputs
        props.onClose()
        props.onRequestModelAccessSetup?.()
    }

    /**
     * Alt+1 to Alt+9 pick that favourite while the picker is open; Mod+D
     * stars or unstars the highlighted row (T3 Code has no key for it).
     */
    handleKeyDown = (event: {
        key: string
        metaKey: boolean
        ctrlKey: boolean
        altKey: boolean
        shiftKey: boolean
        code: string
        preventDefault: () => void
        stopPropagation: () => void
    }): void => {
        const isMac = this.state.modKeyLabel === '⌘'
        if (
            event.key.toLowerCase() === 'd' &&
            (isMac ? event.metaKey : event.ctrlKey) &&
            !event.altKey &&
            !event.shiftKey &&
            (isMac ? !event.ctrlKey : !event.metaKey)
        ) {
            const modelId = this.state.highlightedModelId
            const { onToggleFavoriteModel } = this.currentInputs.props
            if (!modelId || !onToggleFavoriteModel) return
            event.preventDefault()
            event.stopPropagation()
            onToggleFavoriteModel(modelId)
            return
        }
        const index = getFavoriteModelHotkeyIndex(event)
        if (index == null) return
        const modelValue = this.currentInputs.props.favoriteModelIds?.[index]
        if (!modelValue) return
        event.preventDefault()
        event.stopPropagation()
        this.selectModel(modelValue)
    }

    private updateMobileSheetPreference = (): void => {
        if (this.mediaQuery != null) {
            this.setState({ shouldUseMobileSheet: this.mediaQuery.matches })
        }
    }
}

function getInitialRailId(props: AIChatModelSelectorDropdownProps): string {
    if (props.favoriteModelIds?.length) return AI_CHAT_MODEL_PICKER_FAVORITES_ID
    const selection = parseModelSelectionValue(props.selectedModelValue)
    const selectedProvider =
        selection?.source.type === 'provider_runtime'
            ? selection.source.provider
            : selection?.source.type === 'openrouter'
              ? 'openrouter'
              : undefined
    return (
        props.providers.find((provider) => provider.id === selectedProvider)
            ?.id ??
        props.providers[0]?.id ??
        AI_CHAT_MODEL_PICKER_FAVORITES_ID
    )
}

/**
 * The picker's list: the active rail entry's models, or every model while a
 * search is typed (T3 Code searches across all providers).
 */
export function getModelPickerView(
    props: AIChatModelSelectorDropdownProps,
    state: Pick<
        AIChatModelSelectorDropdownLogicState,
        'query' | 'activeRailId' | 'openRouterSort'
    >,
): AIChatModelPickerView {
    const allModels = new Map<string, AIChatSelectedModel>()
    for (const provider of props.providers) {
        for (const model of props.modelsByProvider[provider.id] ?? []) {
            if (!allModels.has(model.id)) allModels.set(model.id, model)
        }
    }
    const favoriteModels = (props.favoriteModelIds ?? []).flatMap((id) => {
        const model = allModels.get(id)
        return model ? [model] : []
    })
    const providerModels = state.query.trim()
        ? Array.from(allModels.values())
        : state.activeRailId === AI_CHAT_MODEL_PICKER_FAVORITES_ID
          ? favoriteModels
          : state.activeRailId === OPENROUTER_RAIL_ID && state.openRouterSort
            ? [...(props.modelsByProvider[OPENROUTER_RAIL_ID] ?? [])].sort(
                  OPENROUTER_SORT_COMPARATORS[state.openRouterSort],
              )
            : (props.modelsByProvider[state.activeRailId] ?? [])
    const listModels = props.defaultOption
        ? [props.defaultOption, ...providerModels]
        : providerModels
    const selectedModel =
        props.defaultOption?.id === props.selectedModelValue
            ? props.defaultOption
            : allModels.get(props.selectedModelValue)
    const thinkingLevels =
        selectedModel?.thinkingLevels ?? DEFAULT_THINKING_LEVELS
    return {
        listModels,
        selectedModel,
        thinkingLevels,
        supportsFastMode: selectedModel?.supportsFastMode === true,
        showsOpenRouterKeyField:
            props.openRouterKey != null &&
            !props.openRouterKey.hasKey &&
            state.activeRailId === OPENROUTER_RAIL_ID &&
            !state.query.trim(),
        activeWarning:
            props.providers.find(
                (provider) => provider.id === state.activeRailId,
            )?.warning ?? null,
    }
}

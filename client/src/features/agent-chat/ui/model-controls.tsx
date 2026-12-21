import { CHAT_FONT_FAMILY } from '@/features/shared-composer/ui/composer-surface'
import { useOverlay } from '@/features/core/ui/components/overlay'
import {
    Alert,
    AlertAction,
    AlertDescription,
} from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import {
    Autocomplete,
    AutocompleteEmpty,
    AutocompleteInput,
    AutocompleteItem,
    AutocompleteList,
} from '@/features/core/ui/coss/autocomplete'
import {
    SegmentedControl,
    SegmentedControlItem,
} from '@/features/core/ui/coss/segmented-control'
import { Input } from '@/features/core/ui/coss/input'
import {
    Menu,
    MenuPopup,
    MenuRadioGroup,
    MenuRadioItem,
} from '@/features/core/ui/components/responsive-menu'
import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import { Separator } from '@/features/core/ui/coss/separator'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { Tabs, TabsList, TabsTab } from '@/features/core/ui/coss/tabs'
import {
    ToggleGroup,
    ToggleGroupItem,
} from '@/features/core/ui/coss/toggle-group'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { KeyDisplay } from '@/features/core/ui/components/key-display'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import type { Placement } from '@/features/core/ui/components/overlay'
import { useRef, type FC } from 'react'
import type {
    AIChatModelSpeed,
    AIChatSelectedModel,
    OpenRouterApiKeyStatus,
} from '@app/common/features/ai-chat/types'
import {
    formatAIChatModelNameWithoutProviderPrefix,
    getAIChatModelProviderId,
    normalizeAIChatModelProviderId,
} from '../utils/model-provider-display'
import { parseProviderRuntimeModelSelectionValue } from '@app/common/features/ai-runtime/model-selection'
import {
    AI_THINKING_LEVEL_LABELS,
    type AIThinkingLevel,
} from '@app/common/features/prompt-templates/storage/types'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import {
    Empty,
    EmptyContent,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
} from '@/features/core/ui/coss/empty'
import { ResolvedImage } from '@/features/image-support/ui/resolved-image'
import { MobileBottomSheetPortal } from '@/features/mobile-bottom-sheet'
import { useUIContext } from '@/ui-scripts/context-provider'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import type { IconKeys } from '@/features/icons/types'
import {
    AIChatModelSelectorDropdownLogic,
    FAVORITE_MODEL_HOTKEY_COUNT,
    OPENROUTER_MODEL_SORT_OPTIONS,
    OPENROUTER_RAIL_ID,
    formatPricePerMillion,
    getModelPickerView,
} from './ai-chat-model-selector-dropdown-logic'
import {
    AI_CHAT_MODEL_PICKER_FAVORITES_ID,
    type AIChatModelPickerProvider,
} from './model-selection'
import {
    ArrowDownToLineIcon,
    ArrowDownUpIcon,
    ArrowUpFromLineIcon,
    CheckIcon,
    RefreshCwIcon,
    SearchIcon,
    StarIcon,
    TriangleAlertIcon,
    ZapIcon,
} from '@/features/icons'
import { lazySurface } from '@/features/global-ui-state/ui/full-screen-overlay/lazy-surface'

import {
    AI_MODEL_PROVIDER_ICON_KEYS,
    THEME_AWARE_AI_MODEL_PROVIDER_ICON_KEYS,
} from './model-provider-icons'

export function getAIModelProviderIcon(
    model: Pick<AIChatSelectedModel, 'id' | 'provider'>,
): IconKeys | undefined {
    // An OpenRouter selection value wraps `vendor/model`; show the vendor's icon.
    const runtimeModel = parseProviderRuntimeModelSelectionValue(model.id)
    const vendorSeparator = runtimeModel?.modelId.indexOf('/') ?? -1
    const providerId =
        runtimeModel?.provider === 'openrouter' && vendorSeparator > 0
            ? normalizeAIChatModelProviderId(
                  runtimeModel.modelId.slice(0, vendorSeparator),
              )
            : getAIChatModelProviderId(model)

    return providerId ? AI_MODEL_PROVIDER_ICON_KEYS[providerId] : undefined
}

export function isThemeAwareAIModelProviderIcon(icon: IconKeys): boolean {
    return THEME_AWARE_AI_MODEL_PROVIDER_ICON_KEYS.has(icon)
}

export interface AIChatModelSelectorDropdownProps {
    targetRef?: HTMLElement | null
    settingsTitle?: string
    placement?: Placement
    offset?: number
    width?: number | string
    portalContainer?: HTMLElement | ShadowRoot
    onClose: () => void
    /** The rail's provider entries; favourites come first when given. */
    providers: AIChatModelPickerProvider[]
    /** Each provider's models; a model's id is its selection value. */
    modelsByProvider: Record<string, AIChatSelectedModel[]>
    selectedModelValue: string
    onSelectedModelChange: (value: string) => void
    /**
     * A first row that is no model of a provider, such as a prompt
     * template's "use the chat model". It has no star.
     */
    defaultOption?: AIChatSelectedModel
    /** Favourite model values in order; absent hides favourites. */
    favoriteModelIds?: string[]
    onToggleFavoriteModel?: (value: string) => void
    selectedThinkingLevel?: AIThinkingLevel
    onSelectedThinkingLevelChange?: (value: AIThinkingLevel) => void
    selectedSpeed?: AIChatModelSpeed
    onSelectedSpeedChange?: (value: AIChatModelSpeed) => void
    /** Refreshes the model lists of a rail entry (favourites: all). */
    onRefreshModels?: (railId: string) => void | Promise<void>
    isRefreshingModels?: boolean
    modelLoadError?: string | null
    onReconnectProvider?: (providerId: string) => void
    onRequestModelAccessSetup?: () => void
    /** The OpenRouter rail asks for a key while none is set. */
    openRouterKey?: AIChatModelPickerOpenRouterKey
}

export interface AIChatModelPickerOpenRouterKey {
    hasKey: boolean
    draft: string
    isSaving: boolean
    /** Why the saved key does not work, if it does not. */
    error: string | null
    onDraftChange: (value: string) => void
    onSave: () => void
}

/** The chat's model lists and favourites, for other pickers such as templates. */
export type AIChatModelPickerSource = Pick<
    AIChatModelSelectorDropdownProps,
    | 'providers'
    | 'modelsByProvider'
    | 'favoriteModelIds'
    | 'onToggleFavoriteModel'
    | 'onRefreshModels'
    | 'isRefreshingModels'
    | 'modelLoadError'
    | 'onReconnectProvider'
> & {
    /** Loads the model lists when a picker opens. */
    onOpen?: () => void
}

export interface AIChatModelPickerOverlayProps {
    isOpen: boolean
    onClose: () => void
    openRouterKeyDraft: string
    openRouterKeyStatus?: OpenRouterApiKeyStatus | null
    isSavingOpenRouterKey?: boolean
    openRouterKeyMutationResult?: 'saved' | 'removed' | null
    openRouterKeyOptimisticStatus?: OpenRouterApiKeyStatus | null
    onOpenRouterKeyDraftChange: (value: string) => void
    onSaveOpenRouterKey: () => void
    onRemoveOpenRouterKey?: () => void
    availableModelsError: string | null
}

export const formatModelSelectorLabel =
    formatAIChatModelNameWithoutProviderPrefix

const getSelectedModelDisplayName = (model: AIChatSelectedModel): string =>
    model.name?.trim() || model.id

const getSelectedModelDisplayLabel = (model: AIChatSelectedModel): string =>
    formatModelSelectorLabel(getSelectedModelDisplayName(model))

// The OpenRouter key dialog loads when it first opens.
export const AIChatModelPickerOverlay = lazySurface(() =>
    import('./model-picker-overlay').then(
        (module) => module.AIChatModelPickerOverlay,
    ),
)

const ProviderIcon = (props: {
    model: Pick<AIChatSelectedModel, 'id' | 'provider'>
    className?: string
}) => {
    const context = useUIContext()
    // An OpenRouter model without a vendor icon shows the greyed OpenRouter icon.
    const isOpenRouterModel =
        parseProviderRuntimeModelSelectionValue(props.model.id)?.provider ===
        'openrouter'
    const vendorIcon = getAIModelProviderIcon(props.model)
    if (!vendorIcon && !isOpenRouterModel) return null
    const icon = vendorIcon ?? 'openrouter'
    const isThemeAware = isThemeAwareAIModelProviderIcon(icon)
    // The icon resolves asynchronously; the fixed-size box keeps the label from shifting meanwhile.
    return (
        <span
            aria-hidden
            className={cn(
                'inline-flex size-4 shrink-0',
                !vendorIcon && 'opacity-50',
                props.className,
            )}
        >
            <ResolvedImage
                src={context.services.icons.getIconURL(icon)}
                alt=""
                className={cn('size-full', isThemeAware && 'dark:invert')}
                data-theme-aware={isThemeAware ? 'true' : undefined}
            />
        </span>
    )
}

/**
 * The chat model picker, after T3 Code's: a rail of favourites and providers,
 * the searchable model list, the reasoning levels of the selected model, and
 * a footer with Standard or Fast and Refresh.
 */
export const AIChatModelSelectorDropdown: FC<
    AIChatModelSelectorDropdownProps
> = (props) => {
    const initialInputRef = useRef<HTMLInputElement>(null)
    const context = useUIContext()
    const globalState = useLogicState(context.globalLogic)
    const { logic, state } = useLogic({
        LogicClass: AIChatModelSelectorDropdownLogic,
        deps: {},
        inputs: {
            props,
            window: typeof window === 'undefined' ? null : window,
        },
    })
    const view = getModelPickerView(props, state)
    const favoriteModelIds = props.favoriteModelIds ?? []
    const portalContainer =
        props.portalContainer ??
        context.shadowRoot ??
        (typeof document === 'undefined' ? undefined : document.body)
    const shouldRenderAsMobileSheet =
        (globalState.isMobile || state.shouldUseMobileSheet) &&
        portalContainer != null
    const showsReasoning = props.onSelectedThinkingLevelChange != null
    const { setSortButtonElement } = logic
    const isOpenRouterRail = state.activeRailId === OPENROUTER_RAIL_ID
    const sortOverlay = useResponsiveOverlay({
        kind: 'menu',
        isOpen: state.isSortMenuOpen && isOpenRouterRail,
        targetRef: state.sortButtonElement,
        onClose: logic.closeSortMenu,
        placement: 'bottom-end',
        portalContainer,
    })
    const displayedSpeed: AIChatModelSpeed = view.supportsFastMode
        ? (props.selectedSpeed ?? 'standard')
        : 'standard'
    const reasoning = showsReasoning ? (
        <div
            className={cn(
                'flex min-w-0 flex-col gap-1 p-2',
                shouldRenderAsMobileSheet ? 'w-full' : 'w-48 shrink-0',
            )}
        >
            <div className="flex min-w-0 items-center justify-between gap-2 px-2 py-1 text-sm">
                <span className="text-muted-foreground">Reasoning</span>
                {view.selectedModel ? (
                    <span className="min-w-0 truncate text-xs text-muted-foreground">
                        {getSelectedModelDisplayLabel(view.selectedModel)}
                    </span>
                ) : null}
            </div>
            {view.thinkingLevels.length > 0 ? (
                <ToggleGroup
                    aria-label="Reasoning level"
                    size="sm"
                    orientation={
                        shouldRenderAsMobileSheet ? 'horizontal' : 'vertical'
                    }
                    value={[props.selectedThinkingLevel ?? 'auto']}
                    onValueChange={logic.selectThinkingLevel}
                    className={
                        shouldRenderAsMobileSheet
                            ? 'flex-wrap'
                            : 'w-full flex-col'
                    }
                >
                    {view.thinkingLevels.map((level) => (
                        <ToggleGroupItem
                            key={level}
                            value={level}
                            className={cn(
                                !shouldRenderAsMobileSheet &&
                                    'w-full justify-between',
                            )}
                        >
                            {AI_THINKING_LEVEL_LABELS[level]}
                            {!shouldRenderAsMobileSheet &&
                            (props.selectedThinkingLevel ?? 'auto') ===
                                level ? (
                                <CheckIcon aria-hidden />
                            ) : null}
                        </ToggleGroupItem>
                    ))}
                </ToggleGroup>
            ) : (
                <span className="px-2 py-1 text-sm text-muted-foreground">
                    This model has no reasoning levels.
                </span>
            )}
        </div>
    ) : null
    const content = (
        // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Picker container captures bubbled Mod+D and Alt+1..9 shortcuts from the focusable controls inside.
        <div
            data-chat-provider-model-picker=""
            className="flex min-h-0 min-w-0 flex-col text-sm"
            style={{ fontFamily: CHAT_FONT_FAMILY }}
            onKeyDown={logic.handleKeyDown}
        >
            <div
                className={cn(
                    'flex min-h-0 min-w-0',
                    shouldRenderAsMobileSheet ? 'h-72' : 'h-86.5',
                )}
            >
                <Tabs
                    orientation="vertical"
                    value={state.activeRailId}
                    onValueChange={logic.setActiveRail}
                >
                    <TabsList
                        variant="underline"
                        aria-label="Model providers"
                        className="w-11 justify-start"
                    >
                        {props.favoriteModelIds ? (
                            <LazyTooltip
                                content="Favourites"
                                placement="right"
                                render={
                                    <TabsTab
                                        value={
                                            AI_CHAT_MODEL_PICKER_FAVORITES_ID
                                        }
                                        aria-label="Favourites"
                                        className="grow-0 justify-center"
                                    />
                                }
                            >
                                <StarIcon className="size-4.5" />
                            </LazyTooltip>
                        ) : null}
                        {props.providers.map((provider) => (
                            <LazyTooltip
                                key={provider.id}
                                content={provider.warning ?? provider.label}
                                placement="right"
                                render={
                                    <TabsTab
                                        value={provider.id}
                                        aria-label={
                                            provider.warning
                                                ? `${provider.label}: ${provider.warning}`
                                                : provider.label
                                        }
                                        className="relative grow-0 justify-center"
                                    />
                                }
                            >
                                <ProviderIcon
                                    model={{
                                        id: provider.id,
                                        provider:
                                            provider.modelProvider ??
                                            provider.id,
                                    }}
                                />
                                {provider.warning ? (
                                    <TriangleAlertIcon
                                        aria-hidden
                                        className="absolute -right-1 -top-1 size-3 text-warning"
                                    />
                                ) : null}
                            </LazyTooltip>
                        ))}
                    </TabsList>
                </Tabs>
                <Separator orientation="vertical" />
                <div
                    className={cn(
                        'flex min-h-0 min-w-0 flex-col',
                        shouldRenderAsMobileSheet ? 'flex-1' : 'w-100 shrink',
                    )}
                >
                    {view.showsOpenRouterKeyField && props.openRouterKey ? (
                        <Empty className="justify-start">
                            <EmptyHeader>
                                <EmptyMedia variant="icon">
                                    <ProviderIcon
                                        model={{
                                            id: 'openrouter',
                                            provider: 'openrouter',
                                        }}
                                    />
                                </EmptyMedia>
                                <EmptyTitle>Add OpenRouter key</EmptyTitle>
                                <EmptyDescription>
                                    Pick from hundreds of models. Get a key{' '}
                                    <a
                                        href="https://openrouter.ai/settings/keys"
                                        target="_blank"
                                        rel="noopener noreferrer"
                                    >
                                        here
                                    </a>
                                    .
                                </EmptyDescription>
                            </EmptyHeader>
                            <EmptyContent>
                                {props.openRouterKey.error ? (
                                    <Alert variant="error">
                                        <AlertDescription>
                                            {props.openRouterKey.error}
                                        </AlertDescription>
                                    </Alert>
                                ) : null}
                                {props.modelLoadError ? (
                                    <Alert variant="error">
                                        <AlertDescription>
                                            {props.modelLoadError}
                                        </AlertDescription>
                                    </Alert>
                                ) : null}
                                <div className="flex w-full items-center gap-2">
                                    <Input
                                        ref={initialInputRef}
                                        value={props.openRouterKey.draft}
                                        aria-label="OpenRouter API key"
                                        placeholder="sk-or-v1-..."
                                        onChange={(event) =>
                                            props.openRouterKey?.onDraftChange(
                                                event.target.value,
                                            )
                                        }
                                        onKeyDown={
                                            logic.handleOpenRouterKeyKeyDown
                                        }
                                    />
                                    <Button
                                        size="sm"
                                        loading={props.openRouterKey.isSaving}
                                        onClick={props.openRouterKey.onSave}
                                    >
                                        Save key
                                    </Button>
                                </div>
                            </EmptyContent>
                        </Empty>
                    ) : (
                        <Autocomplete
                            inline
                            open
                            autoHighlight="always"
                            keepHighlight
                            mode="list"
                            items={view.listModels}
                            onItemHighlighted={logic.setHighlightedModel}
                            itemToStringValue={(model) =>
                                getSelectedModelDisplayName(model)
                            }
                            value={state.query}
                            onValueChange={logic.setQuery}
                        >
                            <div
                                className={cn(
                                    'flex items-center gap-2 p-2',
                                    shouldRenderAsMobileSheet && 'pt-4',
                                )}
                            >
                                <div className="min-w-0 flex-1">
                                    <AutocompleteInput
                                        ref={initialInputRef}
                                        showClear
                                        startAddon={<SearchIcon />}
                                        placeholder="Search models..."
                                        aria-label="Search models"
                                    />
                                </div>
                                {isOpenRouterRail ? (
                                    <Button
                                        ref={setSortButtonElement}
                                        variant="outline"
                                        size="icon"
                                        aria-label="Sort models"
                                        aria-haspopup="menu"
                                        aria-expanded={state.isSortMenuOpen}
                                        onClick={logic.toggleSortMenu}
                                    >
                                        <ArrowDownUpIcon />
                                    </Button>
                                ) : null}
                            </div>
                            {isOpenRouterRail ? (
                                <Menu {...sortOverlay.rootProps} modal={false}>
                                    <MenuPopup
                                        anchor={state.sortButtonElement}
                                        {...sortOverlay.positionProps}
                                        portalProps={sortOverlay.portalProps}
                                        {...sortOverlay.popupProps}
                                        {...sortOverlay.focusProps}
                                        {...sortOverlay.menuPopupProps}
                                        aria-label="Sort models"
                                        className="w-max"
                                    >
                                        <MenuRadioGroup
                                            value={state.openRouterSort ?? ''}
                                            onValueChange={
                                                logic.setOpenRouterSort
                                            }
                                        >
                                            {OPENROUTER_MODEL_SORT_OPTIONS.map(
                                                (option) => (
                                                    <MenuRadioItem
                                                        key={option.value}
                                                        value={option.value}
                                                    >
                                                        {option.label}
                                                    </MenuRadioItem>
                                                ),
                                            )}
                                        </MenuRadioGroup>
                                    </MenuPopup>
                                </Menu>
                            ) : null}
                            {view.activeWarning && !state.query.trim() ? (
                                <Alert
                                    variant="warning"
                                    className="mx-2 w-auto"
                                >
                                    <TriangleAlertIcon />
                                    <AlertDescription>
                                        {view.activeWarning}
                                    </AlertDescription>
                                    {props.onReconnectProvider ? (
                                        <AlertAction>
                                            <Button
                                                size="xs"
                                                variant="outline"
                                                onClick={
                                                    logic.reconnectProvider
                                                }
                                            >
                                                Reconnect
                                            </Button>
                                        </AlertAction>
                                    ) : null}
                                </Alert>
                            ) : null}
                            {props.modelLoadError ? (
                                <Alert
                                    variant="warning"
                                    className="mx-2 w-auto"
                                >
                                    <AlertDescription>
                                        {props.modelLoadError}
                                    </AlertDescription>
                                </Alert>
                            ) : null}
                            <AutocompleteEmpty>
                                {state.activeRailId ===
                                    AI_CHAT_MODEL_PICKER_FAVORITES_ID &&
                                !state.query.trim()
                                    ? 'Star a model to add it to your favourites.'
                                    : 'No models found'}
                            </AutocompleteEmpty>
                            {props.onRequestModelAccessSetup &&
                            view.listModels.length === 0 ? (
                                <Alert
                                    variant="warning"
                                    className="mx-2 w-auto"
                                >
                                    <AlertDescription>
                                        Connect a provider account to use its
                                        models.
                                    </AlertDescription>
                                    <AlertAction>
                                        <Button
                                            size="xs"
                                            variant="outline"
                                            onClick={
                                                logic.requestModelAccessSetup
                                            }
                                        >
                                            Connect provider
                                        </Button>
                                    </AlertAction>
                                </Alert>
                            ) : null}
                            <div className="flex min-h-0 flex-1 flex-col">
                                <AutocompleteList>
                                    {(model: AIChatSelectedModel) => {
                                        const favoriteIndex =
                                            favoriteModelIds.indexOf(model.id)
                                        const isFavorite = favoriteIndex >= 0
                                        return (
                                            <AutocompleteItem
                                                key={model.id}
                                                value={model}
                                                className={cn(
                                                    'group w-full min-w-0 cursor-pointer',
                                                    shouldRenderAsMobileSheet &&
                                                        'min-h-11',
                                                )}
                                                onClick={() =>
                                                    logic.selectModel(model.id)
                                                }
                                            >
                                                <ProviderIcon model={model} />
                                                <span className="ms-2 min-w-0 flex-1 truncate">
                                                    {getSelectedModelDisplayLabel(
                                                        model,
                                                    )}
                                                </span>
                                                {model.inputPricePerMillion !=
                                                    null &&
                                                model.outputPricePerMillion !=
                                                    null ? (
                                                    <span className="ms-2 flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                                                        <span className="inline-flex items-center gap-1">
                                                            <ArrowDownToLineIcon className="size-3" />
                                                            {formatPricePerMillion(
                                                                model.inputPricePerMillion,
                                                            )}
                                                        </span>
                                                        <span className="inline-flex items-center gap-1">
                                                            <ArrowUpFromLineIcon className="size-3" />
                                                            {formatPricePerMillion(
                                                                model.outputPricePerMillion,
                                                            )}
                                                        </span>
                                                    </span>
                                                ) : null}
                                                {model.id ===
                                                props.selectedModelValue ? (
                                                    <CheckIcon
                                                        aria-label="Selected"
                                                        className="ms-2 size-4 shrink-0"
                                                    />
                                                ) : null}
                                                {props.onToggleFavoriteModel &&
                                                model.id !==
                                                    props.defaultOption?.id ? (
                                                    <LazyTooltip
                                                        content={`${
                                                            isFavorite
                                                                ? 'Remove from favourites'
                                                                : 'Add to favourites'
                                                        } (${state.modKeyLabel}D)`}
                                                        render={
                                                            <Button
                                                                variant="ghost"
                                                                size="icon-xs"
                                                                aria-label={
                                                                    isFavorite
                                                                        ? 'Remove from favourites'
                                                                        : 'Add to favourites'
                                                                }
                                                                aria-keyshortcuts={
                                                                    state.modKeyLabel ===
                                                                    '⌘'
                                                                        ? 'Meta+D'
                                                                        : 'Control+D'
                                                                }
                                                                aria-pressed={
                                                                    isFavorite
                                                                }
                                                                className={cn(
                                                                    'ms-2',
                                                                    !isFavorite &&
                                                                        'opacity-0 group-hover:opacity-100 group-data-highlighted:opacity-100',
                                                                )}
                                                                onClick={(
                                                                    event,
                                                                ) =>
                                                                    logic.handleFavoriteClick(
                                                                        event,
                                                                        model.id,
                                                                    )
                                                                }
                                                            />
                                                        }
                                                    >
                                                        <StarIcon
                                                            className={cn(
                                                                isFavorite &&
                                                                    'fill-current',
                                                            )}
                                                        />
                                                    </LazyTooltip>
                                                ) : null}
                                                {isFavorite &&
                                                !shouldRenderAsMobileSheet &&
                                                favoriteIndex <
                                                    FAVORITE_MODEL_HOTKEY_COUNT ? (
                                                    <KeyDisplay
                                                        keys={[
                                                            `${state.altKeyLabel}${
                                                                favoriteIndex +
                                                                1
                                                            }`,
                                                        ]}
                                                    />
                                                ) : null}
                                            </AutocompleteItem>
                                        )
                                    }}
                                </AutocompleteList>
                            </div>
                        </Autocomplete>
                    )}
                </div>
                {reasoning && !shouldRenderAsMobileSheet ? (
                    <>
                        <Separator orientation="vertical" />
                        {reasoning}
                    </>
                ) : null}
            </div>
            {reasoning && shouldRenderAsMobileSheet ? (
                <>
                    <Separator />
                    {reasoning}
                </>
            ) : null}
            <Separator />
            <div className="flex items-center justify-between gap-2 p-2">
                {props.onSelectedSpeedChange ? (
                    <SegmentedControl aria-label="Speed" role="group" size="sm">
                        <SegmentedControlItem
                            aria-pressed={displayedSpeed === 'standard'}
                            data-checked={
                                displayedSpeed === 'standard' ? '' : undefined
                            }
                            onClick={() => logic.selectSpeed('standard')}
                        >
                            Standard
                        </SegmentedControlItem>
                        {view.supportsFastMode ? (
                            <SegmentedControlItem
                                aria-pressed={displayedSpeed === 'fast'}
                                data-checked={
                                    displayedSpeed === 'fast' ? '' : undefined
                                }
                                onClick={() => logic.selectSpeed('fast')}
                            >
                                <ZapIcon />
                                Fast
                            </SegmentedControlItem>
                        ) : (
                            <LazyTooltip
                                render={<span className="inline-flex" />}
                                placement="top"
                                content="The selected model doesn't offer fast mode on this account."
                            >
                                <SegmentedControlItem
                                    aria-label="Fast mode unavailable"
                                    disabled
                                >
                                    <ZapIcon />
                                    Fast
                                </SegmentedControlItem>
                            </LazyTooltip>
                        )}
                    </SegmentedControl>
                ) : (
                    <span />
                )}
                {props.onRefreshModels ? (
                    <Button
                        variant="ghost"
                        size="sm"
                        disabled={props.isRefreshingModels}
                        onClick={logic.refreshModels}
                    >
                        {props.isRefreshingModels ? (
                            <Spinner />
                        ) : (
                            <RefreshCwIcon />
                        )}
                        Refresh
                    </Button>
                ) : null}
            </div>
        </div>
    )
    const overlay = useOverlay({
        kind: 'popover',
        // The phone sheet has its own overlay; an open popover without its popup would treat every press in the sheet as outside and close it.
        isOpen: !shouldRenderAsMobileSheet,
        onClose: props.onClose,
        targetRef: props.targetRef,
        placement: props.placement ?? 'top-end',
        offset: props.offset ?? 8,
        width: props.width,
        portalContainer: props.portalContainer,
    })
    if (shouldRenderAsMobileSheet) {
        return (
            <MobileBottomSheetPortal
                portalContainer={portalContainer}
                ariaLabel={props.settingsTitle ?? 'Select model'}
                contentVariant="content"
                initialFocus={() =>
                    portalContainer.querySelector<HTMLInputElement>(
                        '[data-chat-provider-model-picker] input',
                    )
                }
                onClose={props.onClose}
            >
                {content}
            </MobileBottomSheetPortal>
        )
    }
    return (
        <Popover {...overlay.rootProps} modal={false}>
            <PopoverPopup
                anchor={props.targetRef ?? undefined}
                {...overlay.positionProps}
                portalProps={overlay.portalProps}
                {...overlay.popupProps}
                {...overlay.focusProps}
                initialFocus={initialInputRef}
                padding="none"
                className="overflow-hidden"
                style={{
                    width: props.width,
                    fontFamily: CHAT_FONT_FAMILY,
                }}
            >
                {content}
            </PopoverPopup>
        </Popover>
    )
}

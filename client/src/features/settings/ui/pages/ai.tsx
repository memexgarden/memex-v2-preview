import { Fragment } from 'react'
import { Separator } from '@/features/core/ui/coss/separator'
import {
    Card,
    CardFrame,
    CardFrameHeader,
    CardFrameTitle,
    CardFrameDescription,
    CardFrameAction,
} from '@/features/core/ui/coss/card'
import { Field } from '@/features/core/ui/coss/field'
import { SettingsPageProps } from './types'
import { Textarea } from '@/features/core/ui/coss/textarea'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { isOpenRouterKeyStatusConnection } from '@app/common/features/users/settings-storage'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import {
    getTaskPreferenceModelSelectionValue,
    listProviderRuntimeModelOptions,
} from '@app/common/features/ai-runtime/model-catalog'
import Icon from '@/features/icons/icon'
import {
    Select,
    SelectTrigger,
    SelectValue,
    SelectPopup,
    SelectItem,
} from '@/features/core/ui/components/responsive-select'
import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import type { AiRuntimeProvider } from '@app/common/features/ai-runtime'
import {
    AI_RUNTIME_PROVIDER_COLOR_ICONS,
    AI_RUNTIME_PROVIDER_ICONS,
    AI_RUNTIME_PROVIDER_LABELS,
    AI_RUNTIME_TASK_LABELS,
    SETTINGS_AI_RUNTIME_TASK_KINDS,
} from '../constants'
import { RotateCwIcon } from '@/features/icons'

function formatConnectionStatus(authMode: string, status: string): string {
    const mode = authMode === 'subscription' ? 'Subscription' : 'API key'
    const label = status === 'connected' ? 'active' : status.replace(/_/g, ' ')
    return `${mode} ${label}`
}
function ProviderModelLabel({
    provider,
    modelName,
}: {
    provider: AiRuntimeProvider
    modelName: string
}) {
    const { icon, invertInDark } = AI_RUNTIME_PROVIDER_COLOR_ICONS[provider]
    return (
        <span className="inline-flex min-w-0 items-center gap-2">
            <Icon
                icon={icon}
                originalImage
                size={16}
                className={cn(invertInDark && 'dark:invert')}
            />
            <span className="sr-only">
                {AI_RUNTIME_PROVIDER_LABELS[provider]}{' '}
            </span>
            <span className="truncate">{modelName}</span>
        </span>
    )
}
export function AiPage({
    context,
    logic,
    state,
    viewLogic,
    viewState,
    settings,
}: SettingsPageProps) {
    const selectOverlay0 = useResponsiveOverlay({
        kind: 'select',
        isOpen: viewState.openSettingsSelect === 'ai-0',
        onClose: () => viewLogic.setOpenSettingsSelect(null),
        targetRef: viewState.settingsSelectElements['ai-0'] ?? null,
    })
    const chatSelectOverlay = useResponsiveOverlay({
        kind: 'select',
        isOpen: viewState.openSettingsSelect === 'chat',
        onClose: () => viewLogic.setOpenSettingsSelect(null),
        targetRef: viewState.settingsSelectElements['chat'] ?? null,
    })
    const auto_taggingSelectOverlay = useResponsiveOverlay({
        kind: 'select',
        isOpen: viewState.openSettingsSelect === 'auto_tagging',
        onClose: () => viewLogic.setOpenSettingsSelect(null),
        targetRef: viewState.settingsSelectElements['auto_tagging'] ?? null,
    })
    const content_summarySelectOverlay = useResponsiveOverlay({
        kind: 'select',
        isOpen: viewState.openSettingsSelect === 'content_summary',
        onClose: () => viewLogic.setOpenSettingsSelect(null),
        targetRef: viewState.settingsSelectElements['content_summary'] ?? null,
    })
    const taskSelectOverlays = {
        chat: chatSelectOverlay,
        auto_tagging: auto_taggingSelectOverlay,
        content_summary: content_summarySelectOverlay,
    }

    const settingsPluginState = useLogicState(
        context.globalLogic.plugins.settings,
    )
    const storedSettings = settingsPluginState.settings
    // The saved OpenRouter key is listed once, through its key-status entry;
    // its chat runtime connection follows that key and is not managed here.
    const aiProviderConnections = (
        storedSettings?.aiChat.config.aiProviderConnections ?? []
    ).filter(
        (connection) =>
            connection.provider !== 'openrouter' ||
            isOpenRouterKeyStatusConnection(connection),
    )
    const loadState = settingsPluginState.aiProviderConnectionsLoadState
    const emptyMessage =
        loadState === 'running'
            ? 'Loading linked accounts…'
            : loadState === 'error'
              ? 'Could not load linked accounts.'
              : loadState === 'success'
                ? 'No linked accounts yet.'
                : null
    const hasConnectedProviderRuntimeConnection = aiProviderConnections.some(
        (connection) =>
            connection.provider !== 'openrouter' &&
            connection.status === 'connected',
    )
    const providerRuntimeModelOptions = listProviderRuntimeModelOptions({
        connections: aiProviderConnections,
        cachedConnections: settings.aiChat.config.providerRuntime.connections,
    })
        .map((option) => ({
            ...option,
            label: `${AI_RUNTIME_PROVIDER_LABELS[option.provider]} · ${option.modelName}`,
        }))
        .sort((left, right) => left.label.localeCompare(right.label))
    const savedAskProvider =
        settings.aiChat.config.externalAgentLaunchPreference?.provider ?? ''
    // Only providers with a connected account are selectable; a saved
    // provider that is not connected stays shown but disabled.
    const askProviderOptions = (['codex', 'claude', 'grok'] as const)
        .map((provider) => ({
            label: AI_RUNTIME_PROVIDER_LABELS[provider],
            value: provider as string,
            disabled: !aiProviderConnections.some(
                (connection) =>
                    connection.provider === provider &&
                    connection.status === 'connected',
            ),
        }))
        .filter(
            (option) => !option.disabled || option.value === savedAskProvider,
        )
    return (
        <>
            <CardFrame
                render={<section />}
                id="settings-ai-accounts"
                tabIndex={-1}
                aria-label={'Your AI subscriptions and API keys'}
            >
                <CardFrameHeader>
                    <CardFrameTitle render={<h2 />}>
                        {'Your AI subscriptions and API keys'}
                    </CardFrameTitle>
                    <CardFrameDescription>
                        {
                            'Run agent work through your own Codex, Claude, Grok, Muse Code, Kimi, Qwen, or OpenRouter account. Each chat stays pinned to the exact connection it started with.'
                        }
                    </CardFrameDescription>

                    <CardFrameAction className="items-center">
                        {
                            <Button
                                onClick={() => logic.openAiProviderConnection()}
                                variant={'outline'}
                                size={'sm'}
                            >
                                {'Add new'}
                            </Button>
                        }
                    </CardFrameAction>
                </CardFrameHeader>
                <Card>
                    <div className="flex flex-col">
                        {aiProviderConnections.map((connection, index) => {
                            const isValidating =
                                state.aiRuntimeValidatingConnections[
                                    connection.id
                                ] === true
                            return (
                                <Fragment key={connection.id}>
                                    {index > 0 && <Separator />}
                                    <Field
                                        className={
                                            '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                                        }
                                        data-slot={'setting-row'}
                                    >
                                        <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                            <div className="min-w-0 flex-1">
                                                <h3 className="text-sm font-medium">
                                                    {
                                                        <span
                                                            className={cn(
                                                                'flex items-center gap-2 min-w-0',
                                                                undefined,
                                                            )}
                                                        >
                                                            {
                                                                <>
                                                                    <Icon
                                                                        icon={
                                                                            AI_RUNTIME_PROVIDER_ICONS[
                                                                                connection
                                                                                    .provider
                                                                            ]
                                                                        }
                                                                    />
                                                                    {
                                                                        AI_RUNTIME_PROVIDER_LABELS[
                                                                            connection
                                                                                .provider
                                                                        ]
                                                                    }
                                                                </>
                                                            }
                                                        </span>
                                                    }
                                                </h3>
                                                <div className="text-sm text-muted-foreground">
                                                    {formatConnectionStatus(
                                                        connection.authMode,
                                                        connection.status,
                                                    )}
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                {
                                                    <>
                                                        {connection.provider !==
                                                            'openrouter' && (
                                                            <Button
                                                                onClick={() =>
                                                                    void logic.validateAiRuntimeConnection(
                                                                        connection.id,
                                                                    )
                                                                }
                                                                loading={
                                                                    isValidating
                                                                }
                                                                disabled={
                                                                    isValidating
                                                                }
                                                                variant={
                                                                    'outline'
                                                                }
                                                                size={'sm'}
                                                            >
                                                                {'Validate'}
                                                            </Button>
                                                        )}
                                                        <Button
                                                            onClick={() =>
                                                                viewLogic.removeAiProviderConnection(
                                                                    connection,
                                                                )
                                                            }
                                                            variant={'outline'}
                                                            size={'sm'}
                                                        >
                                                            {'Remove'}
                                                        </Button>
                                                    </>
                                                }
                                            </div>
                                        </div>
                                    </Field>
                                </Fragment>
                            )
                        })}
                        {aiProviderConnections.length === 0 && emptyMessage && (
                            <Field
                                className={
                                    '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                                }
                                data-slot={'setting-row'}
                            >
                                <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                    <div className="min-w-0 flex-1">
                                        <h3 className="text-sm font-medium">
                                            {emptyMessage}
                                        </h3>
                                    </div>
                                </div>
                            </Field>
                        )}
                    </div>
                </Card>
            </CardFrame>

            <CardFrame
                render={<section />}
                id="settings-ai-runtime"
                tabIndex={-1}
                aria-label={'Model Choices'}
            >
                <CardFrameHeader>
                    <CardFrameTitle render={<h2 />}>
                        {'Model Choices'}
                    </CardFrameTitle>
                    <CardFrameDescription>
                        {
                            'Choose the provider for Ask and the model used for each workload. Models come from your linked provider accounts and are cached here until you refresh them.'
                        }
                    </CardFrameDescription>

                    <CardFrameAction className="items-center">
                        {
                            <Button
                                onClick={() => {
                                    void logic
                                        .refreshAiRuntimeModels()
                                        .catch(() => undefined)
                                }}
                                loading={state.aiRuntimeState === 'running'}
                                disabled={
                                    state.aiRuntimeState === 'running' ||
                                    !hasConnectedProviderRuntimeConnection
                                }
                                variant={'outline'}
                                size={'sm'}
                            >
                                <RotateCwIcon className="shrink-0" />
                                {'Refresh models'}
                            </Button>
                        }
                    </CardFrameAction>
                </CardFrameHeader>
                <Card>
                    <div className="flex flex-col">
                        {state.aiRuntimeError && (
                            <Field
                                className={
                                    '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                                }
                                data-slot={'setting-row'}
                            >
                                <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                    <div className="min-w-0 flex-1">
                                        <h3 className="text-sm font-medium">
                                            {
                                                <span
                                                    className={cn(
                                                        'text-destructive-foreground',
                                                        undefined,
                                                    )}
                                                >
                                                    {
                                                        <>
                                                            {
                                                                state.aiRuntimeError
                                                            }
                                                        </>
                                                    }
                                                </span>
                                            }
                                        </h3>
                                    </div>
                                </div>
                            </Field>
                        )}
                        {state.aiRuntimeError && <Separator />}
                        <Field
                            className={
                                '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                            }
                            data-slot={'setting-row'}
                        >
                            <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                <div className="min-w-0 flex-1">
                                    <h3 className="text-sm font-medium">
                                        {'Ask button'}
                                    </h3>
                                </div>
                                <div className="flex items-center gap-2">
                                    {
                                        <div
                                            className={cn(
                                                'w-full min-w-0 @min-[32rem]/setting-row:w-58',
                                                undefined,
                                            )}
                                        >
                                            {
                                                <>
                                                    <Select
                                                        {...selectOverlay0.rootProps}
                                                        {...selectOverlay0.modalProps}
                                                        items={
                                                            askProviderOptions
                                                        }
                                                        value={
                                                            settings.aiChat
                                                                .config
                                                                .externalAgentLaunchPreference
                                                                ?.provider ??
                                                            null
                                                        }
                                                        disabled={
                                                            state.aiRuntimeState ===
                                                            'running'
                                                        }
                                                        onOpenChange={(
                                                            open,
                                                            details,
                                                        ) =>
                                                            viewLogic.handleSettingsSelectOpenChange(
                                                                'ai-0',
                                                                open,
                                                                details,
                                                                selectOverlay0.rootProps,
                                                            )
                                                        }
                                                        onValueChange={
                                                            logic.selectAskButtonProvider
                                                        }
                                                    >
                                                        <SelectTrigger
                                                            aria-label={
                                                                'Ask button provider'
                                                            }
                                                            ref={viewLogic.getSettingsSelectElementRef(
                                                                'ai-0',
                                                            )}
                                                        >
                                                            <SelectValue placeholder="Select a provider" />
                                                        </SelectTrigger>
                                                        <SelectPopup
                                                            {...selectOverlay0.positionProps}
                                                            portalProps={
                                                                selectOverlay0.portalProps
                                                            }
                                                            {...selectOverlay0.popupProps}
                                                            {...selectOverlay0.focusProps}
                                                            alignItemWithTrigger={
                                                                false
                                                            }
                                                        >
                                                            {askProviderOptions.map(
                                                                (option) => (
                                                                    <SelectItem
                                                                        key={
                                                                            option.value
                                                                        }
                                                                        value={
                                                                            option.value
                                                                        }
                                                                        disabled={
                                                                            option.disabled
                                                                        }
                                                                    >
                                                                        {
                                                                            option.label
                                                                        }
                                                                    </SelectItem>
                                                                ),
                                                            )}
                                                        </SelectPopup>
                                                    </Select>
                                                </>
                                            }
                                        </div>
                                    }
                                </div>
                            </div>
                        </Field>
                        {SETTINGS_AI_RUNTIME_TASK_KINDS.map((taskKind) => {
                            const preference =
                                state.aiRuntimePreferences[taskKind]
                            const selectedModelValue =
                                getTaskPreferenceModelSelectionValue(
                                    preference,
                                    aiProviderConnections,
                                )
                            const modelPlaceholder =
                                providerRuntimeModelOptions.length > 0
                                    ? 'Select a model'
                                    : hasConnectedProviderRuntimeConnection
                                      ? 'No cached models. Refresh to load.'
                                      : 'Link a provider account to choose a model'
                            return (
                                <Fragment key={taskKind}>
                                    <Separator />
                                    <Field
                                        className={
                                            '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                                        }
                                        data-slot={'setting-row'}
                                    >
                                        <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                            <div className="min-w-0 flex-1">
                                                <h3 className="text-sm font-medium">
                                                    {
                                                        AI_RUNTIME_TASK_LABELS[
                                                            taskKind
                                                        ]
                                                    }
                                                </h3>
                                            </div>
                                            <div className="flex min-w-0 items-center gap-2">
                                                {
                                                    <div
                                                        className={cn(
                                                            'w-full min-w-0 @min-[32rem]/setting-row:w-58',
                                                            undefined,
                                                        )}
                                                    >
                                                        {
                                                            <>
                                                                <Select
                                                                    {...taskSelectOverlays[
                                                                        taskKind
                                                                    ].rootProps}
                                                                    {...taskSelectOverlays[
                                                                        taskKind
                                                                    ]
                                                                        .modalProps}
                                                                    items={
                                                                        providerRuntimeModelOptions
                                                                    }
                                                                    value={
                                                                        selectedModelValue
                                                                    }
                                                                    disabled={
                                                                        providerRuntimeModelOptions.length ===
                                                                        0
                                                                    }
                                                                    onOpenChange={(
                                                                        open,
                                                                        details,
                                                                    ) =>
                                                                        viewLogic.handleSettingsSelectOpenChange(
                                                                            taskKind,
                                                                            open,
                                                                            details,
                                                                            taskSelectOverlays[
                                                                                taskKind
                                                                            ]
                                                                                .rootProps,
                                                                        )
                                                                    }
                                                                    onValueChange={(
                                                                        value,
                                                                    ) =>
                                                                        logic.selectAiRuntimeTaskModel(
                                                                            taskKind,
                                                                            value,
                                                                        )
                                                                    }
                                                                >
                                                                    <SelectTrigger
                                                                        aria-label={`${AI_RUNTIME_TASK_LABELS[taskKind]} model`}
                                                                        ref={viewLogic.getSettingsSelectElementRef(
                                                                            taskKind,
                                                                        )}
                                                                    >
                                                                        <SelectValue>
                                                                            {(
                                                                                value,
                                                                            ) => {
                                                                                const selectedOption =
                                                                                    providerRuntimeModelOptions.find(
                                                                                        (
                                                                                            option,
                                                                                        ) =>
                                                                                            option.value ===
                                                                                            value,
                                                                                    )
                                                                                return selectedOption ? (
                                                                                    <ProviderModelLabel
                                                                                        provider={
                                                                                            selectedOption.provider
                                                                                        }
                                                                                        modelName={
                                                                                            selectedOption.modelName
                                                                                        }
                                                                                    />
                                                                                ) : (
                                                                                    modelPlaceholder
                                                                                )
                                                                            }}
                                                                        </SelectValue>
                                                                    </SelectTrigger>
                                                                    <SelectPopup
                                                                        {...taskSelectOverlays[
                                                                            taskKind
                                                                        ]
                                                                            .positionProps}
                                                                        portalProps={
                                                                            taskSelectOverlays[
                                                                                taskKind
                                                                            ]
                                                                                .portalProps
                                                                        }
                                                                        {...taskSelectOverlays[
                                                                            taskKind
                                                                        ]
                                                                            .popupProps}
                                                                        {...taskSelectOverlays[
                                                                            taskKind
                                                                        ]
                                                                            .focusProps}
                                                                        alignItemWithTrigger={
                                                                            false
                                                                        }
                                                                    >
                                                                        {providerRuntimeModelOptions.map(
                                                                            (
                                                                                option,
                                                                            ) => (
                                                                                <SelectItem
                                                                                    key={
                                                                                        option.value
                                                                                    }
                                                                                    value={
                                                                                        option.value
                                                                                    }
                                                                                >
                                                                                    <ProviderModelLabel
                                                                                        provider={
                                                                                            option.provider
                                                                                        }
                                                                                        modelName={
                                                                                            option.modelName
                                                                                        }
                                                                                    />
                                                                                </SelectItem>
                                                                            ),
                                                                        )}
                                                                    </SelectPopup>
                                                                </Select>
                                                            </>
                                                        }
                                                    </div>
                                                }
                                            </div>
                                        </div>
                                    </Field>
                                </Fragment>
                            )
                        })}
                    </div>
                </Card>
            </CardFrame>

            <CardFrame
                render={<section />}
                id="settings-master-prompt"
                tabIndex={-1}
                aria-label={'Master prompt'}
            >
                <CardFrameHeader>
                    <CardFrameTitle render={<h2 />}>
                        {'Master prompt'}
                    </CardFrameTitle>
                </CardFrameHeader>
                <Card>
                    <div className="flex flex-col">
                        <Field
                            className={
                                '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                            }
                            data-slot={'setting-row'}
                        >
                            <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                <div className="min-w-0 flex-1">
                                    <h3 className="text-sm font-medium">
                                        {'Instructions for every chat'}
                                    </h3>
                                    <div className="text-sm text-muted-foreground">
                                        {
                                            'Injected at runtime after the Memex system prompt and before your thread messages. This is not saved in the chat thread.'
                                        }
                                    </div>
                                </div>
                                <div className="flex items-center gap-2">
                                    {
                                        <Button
                                            onClick={() =>
                                                void logic.setAIChatMasterPrompt(
                                                    viewState.masterPrompt,
                                                )
                                            }
                                            disabled={
                                                state.updateMasterPromptState ===
                                                'running'
                                            }
                                            variant={'outline'}
                                            size={'sm'}
                                        >
                                            {settings.aiChat.config.masterPrompt
                                                ? 'Update prompt'
                                                : 'Save prompt'}
                                        </Button>
                                    }
                                </div>
                            </div>
                            <Textarea
                                value={viewState.masterPrompt}
                                placeholder={
                                    'Add reusable instructions for every AI chat run.'
                                }
                                rows={6}
                                className={cn('mt-1 min-h-32', undefined)}
                                onChange={(event) =>
                                    viewLogic.setMasterPrompt(
                                        event.target.value,
                                    )
                                }
                                ref={undefined}
                                aria-label={'Master prompt'}
                            />
                        </Field>
                    </div>
                </Card>
            </CardFrame>
        </>
    )
}

import {
    Dialog,
    DialogPopup,
    DialogHeader,
    DialogTitle,
    DialogDescription,
    DialogPanel,
} from '@/features/core/ui/coss/dialog'
import { useFullScreenOverlayContext } from '@/features/global-ui-state/ui/full-screen-overlay'
import {
    Menu,
    MenuPopup,
    MenuItem,
} from '@/features/core/ui/components/responsive-menu'
import { Group, GroupSeparator } from '@/features/core/ui/coss/group'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { Input } from '@/features/core/ui/coss/input'

import { cn } from '@/features/core/ui/coss/lib/utils'

import type { FC } from 'react'

import { useLogic } from '@/features/core/logic/use-logic'

import { SubscriptionLogin } from '@/features/ai-runtime/ui/subscription-login'
import type { OpenRouterApiKeyStatus } from '@app/common/features/ai-chat/types'
import {
    AI_RUNTIME_PROVIDERS,
    AI_RUNTIME_SUBSCRIPTION_PROVIDERS,
    type AiRuntimeProvider,
} from '@app/common/features/ai-runtime'
import Icon from '@/features/icons/icon'
import type { IconKeys } from '@/features/icons/types'
import type { AIChatDependencies } from '../ai-chat-logic'
import {
    ProviderConnectionGateLogic,
    type ConnectionProvider,
} from './provider-connection-gate-logic'
import { ChevronDownIcon, ChevronLeftIcon, UnplugIcon } from '@/features/icons'
import {
    Empty,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
} from '@/features/core/ui/coss/empty'
import { Separator } from '@/features/core/ui/coss/separator'

const PROVIDERS: Record<
    ConnectionProvider,
    { label: string; icon: IconKeys; supportsSubscription: boolean }
> = {
    codex: {
        label: 'ChatGPT',
        icon: 'appChatgpt',
        supportsSubscription: true,
    },
    claude: {
        label: 'Claude',
        icon: 'claude',
        supportsSubscription: true,
    },
    grok: {
        label: 'Grok',
        icon: 'aiProviderXAi',
        supportsSubscription: true,
    },
    muse: {
        label: 'Muse Code',
        icon: 'aiProviderMetaLlama',
        supportsSubscription: true,
    },
    kimi: {
        label: 'Kimi',
        icon: 'aiProviderMoonshotai',
        supportsSubscription: true,
    },
    qwen: {
        label: 'Qwen',
        icon: 'aiProviderQwen',
        supportsSubscription: false,
    },
    openrouter: {
        label: 'OpenRouter',
        icon: 'openrouter',
        supportsSubscription: false,
    },
}
const CONNECTION_PROVIDERS: ConnectionProvider[] = [...AI_RUNTIME_PROVIDERS]

export interface ProviderConnectionGateProps extends Pick<
    AIChatDependencies,
    'bgModules' | 'services'
> {
    isDashboard: boolean
    /** `dialog` drops the header block (the dialog supplies it) and the page's vertical centring. */
    layout?: 'page' | 'dialog'
    title?: string
    subtitle?: string
    mode?: 'connection-required' | 'connection-failed'
    defaultProvider?: AiRuntimeProvider
    onAddCredits?: () => void
    onConnected: (
        openRouterKeyStatus?: OpenRouterApiKeyStatus | null,
    ) => Promise<void>
}

export const ProviderConnectionGate: FC<ProviderConnectionGateProps> = (
    props,
) => {
    const { logic, state } = useLogic({
        LogicClass: ProviderConnectionGateLogic,
        deps: {
            services: props.services,
            bgModules: props.bgModules,
        },
        inputs: { ...props },
    })
    const failedProvider = props.defaultProvider ?? state.selectedProvider
    const selectedProvider = state.selectedProvider
    const selectedProviderConfig = PROVIDERS[selectedProvider]
    const isRecoverySaving = state.connectionState === 'running'
    const error =
        [state.error, state.cancelSubscriptionError]
            .filter(Boolean)
            .join(' ') || null

    const providerMenuOverlay = useResponsiveOverlay({
        kind: 'menu',
        isOpen: state.providerMenuTarget != null,
        targetRef: state.providerMenuTarget,
        placement: 'right-start',
        onClose: logic.closeProviderMenu,
    })
    const subscriptionCeremony =
        state.connectionMethod === 'subscription'
            ? state.ceremonies[selectedProvider]
            : undefined
    const isPreparingSubscription =
        state.connectionMethod === 'subscription' &&
        state.connectionState === 'running' &&
        !subscriptionCeremony?.verificationUrl &&
        !subscriptionCeremony?.userCode
    if (state.connectionMethod === 'subscription' && !isPreparingSubscription) {
        const ceremony = subscriptionCeremony

        return (
            <section
                data-testid={'provider-connection-gate'}
                className="box-border flex min-h-full w-full flex-col items-center justify-center gap-8 p-8"
            >
                <Button
                    onClick={logic.resetConnection}
                    variant="ghost"
                    size="sm"
                    className={'-mt-6 -ms-4 self-start'}
                >
                    <ChevronLeftIcon className="shrink-0" />
                    {'Back'}
                </Button>
                <div
                    className={
                        'flex w-full min-h-55 flex-col items-center justify-center gap-3 text-center'
                    }
                >
                    <SubscriptionLogin
                        providerLabel={selectedProviderConfig.label}
                        providerIcon={selectedProviderConfig.icon}
                        ceremony={ceremony}
                        isWaiting={state.isSubscriptionSignInOpen}
                        authorizationCode={state.authorizationCode}
                        codeSubmissionState={state.codeSubmissionState}
                        error={state.error}
                        onContinue={() =>
                            void logic.openSubscriptionSignIn(selectedProvider)
                        }
                        onRetry={() =>
                            logic.chooseSubscription(selectedProvider)
                        }
                        onCodeChange={logic.setAuthorizationCode}
                        onSubmitCode={() =>
                            void logic.submitAuthorizationCode()
                        }
                    />
                    {state.cancelSubscriptionError ? (
                        <Alert variant="error" role="alert">
                            <AlertDescription>
                                {state.cancelSubscriptionError}
                            </AlertDescription>
                        </Alert>
                    ) : null}
                </div>
            </section>
        )
    }

    if (props.mode === 'connection-failed') {
        return (
            <Empty
                data-testid={'provider-connection-gate'}
                className={'box-border min-h-full w-full'}
            >
                <EmptyHeader>
                    <EmptyMedia>
                        <Icon
                            icon={PROVIDERS[failedProvider].icon}
                            size={40}
                            originalImage
                        />
                        <UnplugIcon
                            aria-hidden
                            className="mx-4 size-4 shrink-0 text-destructive-foreground"
                        />
                        <Icon icon="memexLogo" size={40} originalImage />
                    </EmptyMedia>
                    <EmptyTitle>
                        {PROVIDERS[failedProvider].label} connection expired
                    </EmptyTitle>
                    <EmptyDescription>Reconnect to continue</EmptyDescription>
                </EmptyHeader>
                <div className={'flex w-full max-w-105 flex-col gap-3'}>
                    <Group className="w-full">
                        <Button
                            disabled={isRecoverySaving}
                            loading={isPreparingSubscription}
                            onClick={() =>
                                logic.chooseSubscription(selectedProvider)
                            }
                            className="flex-1"
                        >
                            <Icon
                                icon={selectedProviderConfig.icon}
                                size={14}
                            />
                            {`Link ${selectedProviderConfig.label} subscription`}
                        </Button>
                        <GroupSeparator />
                        <Button
                            disabled={isRecoverySaving}
                            aria-label="Choose another AI provider"
                            size="icon"
                            aria-expanded={state.providerMenuTarget != null}
                            onClick={(event) => {
                                event.stopPropagation()
                                logic.openProviderMenu(event.currentTarget)
                            }}
                        >
                            <ChevronDownIcon className="shrink-0" />
                        </Button>
                    </Group>
                    <Menu {...providerMenuOverlay.rootProps} modal={false}>
                        <MenuPopup
                            anchor={state.providerMenuTarget}
                            {...providerMenuOverlay.positionProps}
                            {...providerMenuOverlay.popupProps}
                            {...providerMenuOverlay.focusProps}
                            {...providerMenuOverlay.menuPopupProps}
                            portalProps={providerMenuOverlay.portalProps}
                        >
                            {AI_RUNTIME_SUBSCRIPTION_PROVIDERS.map(
                                (provider) => (
                                    <MenuItem
                                        key={provider}
                                        closeOnClick={false}
                                        aria-current={
                                            provider === selectedProvider
                                                ? true
                                                : undefined
                                        }
                                        onClick={() =>
                                            logic.selectSubscriptionProvider(
                                                provider,
                                            )
                                        }
                                    >
                                        <Icon
                                            icon={PROVIDERS[provider].icon}
                                            size={16}
                                            originalImage
                                        />
                                        {`Link ${PROVIDERS[provider].label} subscription`}
                                    </MenuItem>
                                ),
                            )}
                        </MenuPopup>
                    </Menu>
                    <div className="flex items-center gap-2 text-muted-foreground text-xs">
                        <Separator className="flex-1 w-auto" />
                        OR
                        <Separator className="flex-1 w-auto" />
                    </div>
                    <div className={'flex min-w-0 items-center gap-2'}>
                        <div className={'min-w-0 flex-1'}>
                            <Input
                                value={state.apiKeyDrafts[selectedProvider]}
                                type={'password'}
                                placeholder={'Enter API key'}
                                aria-label={`${selectedProviderConfig.label} API key`}
                                disabled={isRecoverySaving}
                                onChange={(event) =>
                                    logic.setApiKeyDraft(
                                        selectedProvider,
                                        event.target.value,
                                    )
                                }
                                onKeyDown={(event) =>
                                    logic.handleApiKeyKeyDown(
                                        event,
                                        selectedProvider,
                                    )
                                }
                            />
                        </div>
                        <Button
                            loading={
                                isRecoverySaving &&
                                state.connectionMethod === 'api_key'
                            }
                            disabled={
                                isRecoverySaving ||
                                !state.apiKeyDrafts[selectedProvider].trim()
                            }
                            onClick={() =>
                                void logic.connectApiKey(selectedProvider)
                            }
                        >
                            {'Save'}
                        </Button>
                    </div>
                </div>
                {error ? (
                    <Alert
                        role={'alert'}
                        variant={'error'}
                        className={'max-w-210 text-center'}
                    >
                        {error}
                    </Alert>
                ) : null}
            </Empty>
        )
    }

    const isDialogLayout = props.layout === 'dialog'
    return (
        <section
            data-testid={'provider-connection-gate'}
            className={cn(
                'box-border flex w-full flex-col items-center gap-8',
                isDialogLayout
                    ? 'gap-4'
                    : 'min-h-full justify-center py-8 px-4',
            )}
        >
            {isDialogLayout ? null : (
                <div className={'flex flex-col items-center gap-2 text-center'}>
                    <div
                        aria-label={'Available AI providers'}
                        className={
                            'flex items-center justify-center gap-4 mt-2'
                        }
                    >
                        {CONNECTION_PROVIDERS.map((provider) => (
                            <LazyTooltip
                                key={provider}
                                placement="top"
                                content={PROVIDERS[provider].label}
                                render={
                                    <div
                                        role="img"
                                        aria-label={PROVIDERS[provider].label}
                                        className="flex items-center justify-center"
                                    />
                                }
                            >
                                <Icon
                                    icon={PROVIDERS[provider].icon}
                                    size={'30px'}
                                    originalImage
                                />
                            </LazyTooltip>
                        ))}
                    </div>
                    <h3 className={'m-0'}>
                        {props.title ??
                            (props.isDashboard
                                ? 'Get answers from everything you saved'
                                : 'Summarise/chat with everything you see')}
                    </h3>
                    <span className={'text-muted-foreground'}>
                        {props.subtitle ?? 'Connect your AI to continue'}
                    </span>
                </div>
            )}
            {props.onAddCredits ? (
                <div className={'w-full max-w-105'}>
                    <Button onClick={props.onAddCredits} className={'w-full'}>
                        {'Add credits'}
                    </Button>
                </div>
            ) : null}
            <div
                className={cn(
                    'flex w-full flex-col divide-y',
                    isDialogLayout ? undefined : 'max-w-105',
                )}
            >
                {CONNECTION_PROVIDERS.map((provider) => {
                    const isExpanded = state.expandedProvider === provider
                    const isSaving =
                        state.connectionState === 'running' && isExpanded

                    return (
                        <div
                            key={provider}
                            className={'flex min-w-0 flex-col gap-3 py-3'}
                        >
                            <div className={'flex min-w-0 items-center gap-3'}>
                                <span className={'shrink-0'}>
                                    <Icon
                                        icon={PROVIDERS[provider].icon}
                                        size={'24px'}
                                        originalImage
                                    />
                                </span>
                                <span
                                    className={
                                        'min-w-0 flex-1 truncate font-medium'
                                    }
                                >
                                    {PROVIDERS[provider].label}
                                </span>
                                <div className={'flex shrink-0 gap-2'}>
                                    <Button
                                        aria-label={`Use ${PROVIDERS[provider].label} API key`}
                                        disabled={isSaving}
                                        onClick={() =>
                                            logic.chooseApiKey(provider)
                                        }
                                        variant="outline"
                                        size="sm"
                                    >
                                        {'API key'}
                                    </Button>
                                    {PROVIDERS[provider]
                                        .supportsSubscription && (
                                        <Button
                                            disabled={isSaving}
                                            loading={
                                                isSaving &&
                                                isPreparingSubscription
                                            }
                                            onClick={() =>
                                                logic.chooseSubscription(
                                                    provider as AiRuntimeProvider,
                                                )
                                            }
                                            variant="outline"
                                            size="sm"
                                        >
                                            {'Subscription'}
                                        </Button>
                                    )}
                                </div>
                            </div>
                            {isExpanded &&
                                state.connectionMethod === 'api_key' && (
                                    <div
                                        className={
                                            'flex min-w-0 flex-col items-stretch gap-3'
                                        }
                                    >
                                        <Input
                                            aria-label={`${PROVIDERS[provider].label} API key`}
                                            value={state.apiKeyDrafts[provider]}
                                            type={'password'}
                                            placeholder={'API key'}
                                            onChange={(event) =>
                                                logic.setApiKeyDraft(
                                                    provider,
                                                    event.target.value,
                                                )
                                            }
                                            onKeyDown={(event) =>
                                                logic.handleApiKeyKeyDown(
                                                    event,
                                                    provider,
                                                )
                                            }
                                        />
                                        <Button
                                            loading={isSaving}
                                            onClick={() =>
                                                void logic.connectApiKey(
                                                    provider,
                                                )
                                            }
                                            variant="default"
                                            size="sm"
                                        >
                                            {isSaving
                                                ? 'Connecting…'
                                                : 'Save API key'}
                                        </Button>
                                    </div>
                                )}
                        </div>
                    )
                })}
            </div>
            {error && (
                <Alert
                    role={'alert'}
                    variant={'error'}
                    className={'max-w-210 text-center'}
                >
                    {error}
                </Alert>
            )}
        </section>
    )
}

export function ProviderConnectionOverlay({
    onClose,
    title,
    subtitle,
    ...props
}: ProviderConnectionGateProps & { onClose: () => void }) {
    const dialogOverlay1Context = useFullScreenOverlayContext()
    const dialogOverlay1 = useOverlay({
        kind: 'dialog',
        isOpen: true,
        onClose,
        shouldClose: () => true,
        closeOnClickOutside: false,
        closeOnFocusOut: false,
        restoreFocus: true,
        disableOverlayRegistration: false,
        portalContainer: dialogOverlay1Context.shadowRoot,
        documentSurface: props.isDashboard ? 'owned' : 'injected',
        zIndex: undefined,
    })
    return (
        <Dialog
            {...dialogOverlay1.rootProps}
            {...dialogOverlay1.modalProps}
            disablePointerDismissal
        >
            <DialogPopup
                portalProps={dialogOverlay1.portalProps}
                {...dialogOverlay1.popupProps}
                {...dialogOverlay1.focusProps}
                initialFocus={true}
                aria-label={'Connect your AI provider'}
            >
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{subtitle}</DialogDescription>
                </DialogHeader>
                <DialogPanel>
                    <ProviderConnectionGate {...props} layout="dialog" />
                </DialogPanel>
            </DialogPopup>
        </Dialog>
    )
}

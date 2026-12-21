import { Input } from '@/features/core/ui/coss/input'
import { Alert } from '@/features/core/ui/coss/alert'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { Button } from '@/features/core/ui/coss/button'
import type { ReactNode } from 'react'
import { SourceIcon } from '@/features/icons/source-icon'
import {
    MCP_SETUP_PROVIDERS,
    getMcpSetupProvider,
} from '@/features/onboarding/mcp-setup-providers'
import { CopyButtonWithFeedback } from '@/features/ui-components/copy-button'
import { Textarea } from '@/features/core/ui/coss/textarea'
import {
    Tabs,
    TabsList,
    TabsPanel,
    TabsTab,
} from '@/features/core/ui/coss/tabs'
import {
    type McpSetupStepLogic,
    type McpSetupStepLogicState,
    type McpSetupTab,
} from './logic'
export const McpSetupStep = ({
    logic,
    state,
}: {
    logic: McpSetupStepLogic
    state: McpSetupStepLogicState
}) => {
    const { providerId, apiKey, apiKeyState } = state
    const provider = providerId != null ? getMcpSetupProvider(providerId) : null
    const needsApiKey = provider?.authMode === 'apiKey'
    const agentPrompt = logic.getAgentPrompt(state)
    return (
        <div className={'flex w-full flex-col gap-4'}>
            {provider == null ? (
                <div
                    aria-label={'Choose your AI'}
                    className={'grid grid-cols-3 gap-2.5 max-md:grid-cols-2'}
                >
                    {MCP_SETUP_PROVIDERS.map((option) => (
                        <Button
                            key={option.id}
                            variant={'outline'}
                            size={'lg'}
                            className={'w-full'}
                            onClick={() => logic.selectProvider(option.id)}
                        >
                            <SourceIcon icon={option.icon} size={16} />
                            {option.label}
                        </Button>
                    ))}
                </div>
            ) : null}

            {provider != null && (
                <div className={'flex flex-col gap-4'}>
                    {needsApiKey &&
                        (apiKeyState === 'pristine' ||
                            apiKeyState === 'running') && (
                            <div
                                aria-label={'Loading your API key'}
                                className={
                                    'flex min-h-20 items-center justify-center'
                                }
                            >
                                <Spinner
                                    role={'status'}
                                    aria-label={'Loading'}
                                />
                            </div>
                        )}
                    {needsApiKey && apiKeyState === 'error' && (
                        <Alert role={'alert'}>
                            Could not load your API key.
                            <Button
                                variant={'secondary'}
                                size={'sm'}
                                onClick={logic.retryLoadApiKey}
                            >
                                {'Try again'}
                            </Button>
                        </Alert>
                    )}
                    {(!needsApiKey ||
                        (apiKeyState === 'success' && apiKey != null)) && (
                        <div className={'flex flex-col gap-3'}>
                            <Tabs
                                value={state.tab}
                                onValueChange={(value) =>
                                    logic.setTab(value as McpSetupTab)
                                }
                            >
                                <div
                                    className={
                                        'flex items-center justify-between gap-3'
                                    }
                                >
                                    <TabsList size={'sm'}>
                                        <TabsTab value={'prompt'}>
                                            Prompt
                                        </TabsTab>
                                        <TabsTab value={'details'}>
                                            Details
                                        </TabsTab>
                                    </TabsList>
                                    {state.tab === 'prompt' && (
                                        <CopyButtonWithFeedback
                                            textToCopy={agentPrompt}
                                        />
                                    )}
                                </div>
                                <TabsPanel value={'prompt'}>
                                    <Textarea
                                        value={agentPrompt}
                                        readOnly={true}
                                        rows={7}
                                        size={'sm'}
                                        aria-label={'Prompt for your agent'}
                                    />
                                </TabsPanel>
                                <TabsPanel value={'details'} className={'mt-3'}>
                                    <div className="flex flex-col gap-4">
                                        <CopyField
                                            label={'MCP URL'}
                                            value={logic.mcpUrl}
                                        />
                                        {needsApiKey && apiKey != null && (
                                            <CopyField
                                                label={'API key'}
                                                value={apiKey}
                                            />
                                        )}
                                        <SetupInstructions
                                            provider={provider}
                                        />
                                    </div>
                                </TabsPanel>
                            </Tabs>
                        </div>
                    )}
                </div>
            )}
        </div>
    )
}
const SetupInstructions = ({
    provider,
}: {
    provider: ReturnType<typeof getMcpSetupProvider>
}) => (
    <>
        <span className={'mt-2 flex items-center gap-2 font-semibold text-sm'}>
            <SourceIcon icon={provider.icon} size={'18px'} />
            How to add Memex to {provider.label}
        </span>
        <ol
            className={
                'm-0 flex list-decimal flex-col gap-2 pl-6 text-muted-foreground text-sm leading-relaxed wrap-anywhere'
            }
        >
            {provider.instructions.map((instruction) => (
                <li key={instruction}>{instruction}</li>
            ))}
        </ol>
    </>
)
const CopyField = ({
    label,
    value,
    action,
}: {
    label: string
    value: string
    action?: ReactNode
}) => (
    <div className={'flex items-center gap-3'}>
        <p className={'w-18 shrink-0 whitespace-nowrap font-semibold text-sm'}>
            {label}
        </p>
        <div className={'flex-1 min-w-0'}>
            <Input
                value={value}
                size={'sm'}
                readOnly={true}
                aria-label={label}
            />
        </div>
        <CopyButtonWithFeedback textToCopy={value} />
        {action}
    </div>
)

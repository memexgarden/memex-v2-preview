import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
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
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { Button } from '@/features/core/ui/coss/button'
import { Input } from '@/features/core/ui/coss/input'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { CopyButtonWithFeedback } from '@/features/ui-components/copy-button'
import { getClientPublicEndpoints } from '@/setup/api-url'
function CopyableRow({
    title,
    value,
    canCopy = true,
}: {
    title: string
    value: string
    canCopy?: boolean
}) {
    return (
        <Field
            className={
                '@container/setting-row mx-6 my-4 min-h-12 justify-center'
            }
            data-slot={'setting-row'}
        >
            <div className="flex w-full flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-medium">{title}</h3>
                </div>
                <div className="flex items-center gap-2">
                    {
                        <>
                            <div
                                className={cn(
                                    'flex-1 min-w-0 @min-[32rem]/setting-row:flex-none @min-[32rem]/setting-row:w-50',
                                    cn(
                                        '@min-[32rem]/setting-row:w-70',
                                        undefined,
                                    ),
                                )}
                            >
                                {
                                    <>
                                        <Input
                                            value={value}
                                            readOnly
                                            aria-label={title}
                                            size={'sm'}
                                        />
                                    </>
                                }
                            </div>
                            {canCopy && (
                                <CopyButtonWithFeedback textToCopy={value} />
                            )}
                        </>
                    }
                </div>
            </div>
        </Field>
    )
}
export function McpPage({
    context,
    logic,
    state,
    settings,
}: SettingsPageProps) {
    const globalState = useLogicState(context.globalLogic)
    const userId = globalState.user?.id
    // The full MCP key is only known right after generating it; otherwise
    // only its masked hint is shown.
    const apiKey =
        state.revealedMcpApiKey ?? state.sensitiveSettingHints?.mcpApiKey ?? ''
    const mcpBaseUrl = getClientPublicEndpoints().mcpUrl
    return (
        <CardFrame
            render={<section />}
            id="settings-mcp"
            tabIndex={-1}
            aria-label={settings.mcpServer.label}
        >
            <CardFrameHeader>
                <CardFrameTitle render={<h2 />}>
                    {settings.mcpServer.label}
                </CardFrameTitle>
                <CardFrameDescription>
                    {settings.mcpServer.description}
                </CardFrameDescription>

                <CardFrameAction className="items-center">
                    {
                        <Button
                            onClick={() =>
                                window.open(
                                    'https://docs.memex.garden',
                                    '_blank',
                                )
                            }
                            variant={'outline'}
                            size={'sm'}
                        >
                            {'Visit Docs'}
                        </Button>
                    }
                </CardFrameAction>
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
                                    {'API Key'}
                                </h3>
                            </div>
                            <div className="flex items-center gap-2">
                                {
                                    <>
                                        <div
                                            className={cn(
                                                'flex-1 min-w-0 @min-[32rem]/setting-row:flex-none @min-[32rem]/setting-row:w-50',
                                                cn(
                                                    '@min-[32rem]/setting-row:w-70',
                                                    undefined,
                                                ),
                                            )}
                                        >
                                            {
                                                <>
                                                    <Input
                                                        value={apiKey}
                                                        placeholder="Generate an API key"
                                                        readOnly
                                                        aria-label={
                                                            'MCP API key'
                                                        }
                                                        size={'sm'}
                                                    />
                                                </>
                                            }
                                        </div>
                                        {state.revealedMcpApiKey && (
                                            <CopyButtonWithFeedback
                                                textToCopy={
                                                    state.revealedMcpApiKey
                                                }
                                            />
                                        )}
                                        <Button
                                            onClick={() =>
                                                logic.generateMcpApiKey()
                                            }
                                            disabled={
                                                state.generateMcpApiKeyState ===
                                                'running'
                                            }
                                            variant={'outline'}
                                            size={'sm'}
                                        >
                                            {apiKey
                                                ? 'Reset Key'
                                                : 'Generate Key'}
                                        </Button>
                                    </>
                                }
                            </div>
                        </div>
                        {state.generateMcpApiKeyError && (
                            <Alert variant="error">
                                <AlertDescription>
                                    {state.generateMcpApiKeyError}
                                </AlertDescription>
                            </Alert>
                        )}
                    </Field>
                    {apiKey && userId && (
                        <>
                            <Separator />
                            <CopyableRow
                                title="Server URL"
                                value={mcpBaseUrl}
                            />
                            <Separator />
                            <CopyableRow
                                title="Header name"
                                value="x-api-key"
                            />
                            <Separator />
                            <CopyableRow title="User ID" value={userId} />
                        </>
                    )}
                </div>
            </Card>
        </CardFrame>
    )
}

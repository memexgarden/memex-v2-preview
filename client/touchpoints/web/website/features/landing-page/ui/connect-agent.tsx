import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { useUIContext } from '@/ui-scripts/context-provider'
import { useLogic } from '@/features/core/logic/use-logic'
import { Button } from '@/features/core/ui/coss/button'
import { Tile } from '@/features/core/ui/project-registry/tile/tile'
import { CheckIcon, CopyIcon } from '@/features/icons'
import { SourceIcon } from '@/features/icons/source-icon'
import { useWebsiteDependencies } from '../../../website-dependencies'
import {
    ConnectAgentLogic,
    installPrompt,
    providers,
} from './connect-agent-logic'

export function ConnectAgent() {
    const { services } = useUIContext()
    const { errorHandling } = useWebsiteDependencies()
    const { logic, state } = useLogic({
        LogicClass: ConnectAgentLogic,
        deps: { clipboard: services.clipboard, errorHandling },
    })
    const { promptRef } = logic
    return (
        <div className="mx-auto max-w-3xl">
            <div className="mx-auto grid w-fit grid-cols-5 gap-3 sm:grid-cols-10 sm:gap-4">
                {providers.map((provider) => (
                    <Button
                        key={provider.label}
                        size="icon-xl"
                        variant="ghost"
                        title={provider.label}
                        aria-label={`Copy install prompt for ${provider.label}`}
                        onClick={logic.copyFromProvider}
                        disabled={state.copyState === 'running'}
                    >
                        {'image' in provider ? (
                            <img
                                src={provider.image}
                                alt=""
                                className="size-9"
                            />
                        ) : (
                            <SourceIcon
                                icon={provider.icon}
                                originalImage={provider.originalImage}
                                size={'size' in provider ? provider.size : 36}
                            />
                        )}
                    </Button>
                ))}
            </div>
            <Tile
                ref={promptRef}
                size="compact"
                className="mt-24 flex flex-col items-center"
            >
                <div className="w-full rounded-2xl bg-background p-4 text-center shadow-sm sm:p-6">
                    <code className="select-all text-base wrap-anywhere sm:text-xl">
                        {installPrompt}
                    </code>
                </div>
                <Button
                    size="xl"
                    className="w-full"
                    onClick={logic.copy}
                    disabled={state.copyState === 'running'}
                    aria-live="polite"
                >
                    {state.copyState === 'success' ? (
                        <CheckIcon />
                    ) : (
                        <CopyIcon />
                    )}
                    {state.copyState === 'success'
                        ? 'Copied to clipboard'
                        : 'Copy Prompt'}
                </Button>
                {state.copyState === 'error' && (
                    <Alert variant="error">
                        <AlertDescription>
                            Couldn’t copy the prompt. Select it above to copy it
                            manually.
                        </AlertDescription>
                    </Alert>
                )}
            </Tile>
        </div>
    )
}

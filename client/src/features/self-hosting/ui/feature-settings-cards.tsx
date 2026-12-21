import { formatCredits } from '@app/common/features/entitlements/utils/usage-balance'
import { Fragment } from 'react'
import type { AuthServiceInterface } from '@app/common/features/auth/services/types'
import { useLogic } from '@/features/core/logic/use-logic'
import { ConfirmationDialog } from '@/features/core/ui/components/confirmation-dialog'
import {
    Alert,
    AlertAction,
    AlertDescription,
} from '@/features/core/ui/coss/alert'
import { Badge } from '@/features/core/ui/coss/badge'
import { Button } from '@/features/core/ui/coss/button'
import { Form } from '@/features/core/ui/coss/form'
import { useGlobalReader } from '@/features/core/ui/global-logic-provider'
import { Input } from '@/features/core/ui/coss/input'
import { Separator } from '@/features/core/ui/coss/separator'
import { useUIContext } from '@/ui-scripts/context-provider'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import { AiSearchSetupDialog } from './ai-search-setup/dialog'
import { AiSearchSetupLogic } from './ai-search-setup/logic'
import { AdminRow, AdminSection, UnloadedRow } from './admin-section'
import { FeatureSettingsLogic } from './feature-settings-logic'
import { MemexAccountCard } from './memex-account/card'
import { MemexAccountLogic } from './memex-account/logic'
import { ProviderCredentialsDialog } from './provider-credentials-dialog'
import { SIGN_UP_PROVIDERS, SIGN_UP_PROVIDER_IDS } from './sign-up-providers'

function RestartRow({
    loading,
    disabled,
    onRestart,
}: {
    loading: boolean
    disabled: boolean
    onRestart: () => void
}) {
    return (
        <>
            <Separator />
            <AdminRow
                title="Restart to apply"
                description="Your changes are saved. Memex uses them after a restart, which takes about a minute."
                value={
                    <Button
                        size="sm"
                        loading={loading}
                        disabled={disabled}
                        onClick={onRestart}
                    >
                        Restart Memex
                    </Button>
                }
            />
        </>
    )
}

/** Inline error when a background refresh fails while cached settings stay visible. */
function RefreshErrorRow({
    error,
    onRetry,
}: {
    error: string
    onRetry: () => void
}) {
    return (
        <>
            <div className="px-6 py-4">
                <Alert variant="error">
                    <AlertDescription>{error}</AlertDescription>
                    <AlertAction>
                        <Button variant="outline" size="sm" onClick={onRetry}>
                            Retry
                        </Button>
                    </AlertAction>
                </Alert>
            </div>
            <Separator />
        </>
    )
}

/** The OpenRouter key, the memex.garden account and the sign-in providers of the instance. */
export function FeatureSettingsCards(props: {
    auth: Pick<AuthServiceInterface, 'refreshIdToken'>
    publicOrigin: string
    errorHandling: ErrorHandlingBackgroundRemoteInterface
}) {
    const { services } = useUIContext()
    const features = useGlobalReader('selfHostingFeatures')
    const { logic, state } = useLogic({
        LogicClass: FeatureSettingsLogic,
        deps: {
            adminUpdate: services.adminUpdate,
            errorHandling: props.errorHandling,
            features,
        },
        inputs: { auth: props.auth, publicOrigin: props.publicOrigin },
    })
    const { logic: memexAccount, state: memexAccountState } = useLogic({
        LogicClass: MemexAccountLogic,
        deps: {
            adminUpdate: services.adminUpdate,
            errorHandling: props.errorHandling,
            features,
        },
        inputs: {
            auth: props.auth,
            publicOrigin: props.publicOrigin,
            onChange: logic.load,
            connected: !!state.settings?.memexServices.connected,
        },
    })
    const { settings, loadError, error, savingKey, restarting } = state
    const { logic: aiSearchSetup, state: aiSearchSetupState } = useLogic({
        LogicClass: AiSearchSetupLogic,
        deps: {
            auth: props.auth,
            adminUpdate: services.adminUpdate,
            errorHandling: props.errorHandling,
            features,
        },
        inputs: { onReady: logic.load },
    })
    const busy = savingKey || restarting !== null
    const keySaved = !!settings?.openRouter.configured
    const showKeyInput = !!settings?.editable && (!keySaved || state.editingKey)

    return (
        <>
            <AdminSection
                id="settings-instance-ai"
                actionNames={['ai']}
                error={error}
                notice={state.notice}
                title="AI search"
                description="Finds saved content by meaning. Paid with your OpenRouter key, or with the credits of your memex.garden account."
            >
                {!settings && (
                    <UnloadedRow
                        title="OpenRouter API key"
                        error={loadError}
                        onRetry={() => void logic.load()}
                    />
                )}
                {settings && loadError && (
                    <RefreshErrorRow
                        error={loadError}
                        onRetry={() => void logic.load()}
                    />
                )}
                {settings &&
                    (settings.memexServices.connected || !keySaved) && (
                        <>
                            <AdminRow
                                title="Memex credits"
                                description={
                                    settings.memexServices.connected && keySaved
                                        ? 'Not used while your OpenRouter key is saved.'
                                        : memexAccountState.prices?.estimate
                                }
                                value={
                                    settings.memexServices.connected ? (
                                        <>
                                            {memexAccountState.account
                                                ?.balanceMicros != null && (
                                                <span className="text-sm">
                                                    {`${formatCredits(memexAccountState.account.balanceMicros)} credits left`}
                                                </span>
                                            )}
                                            <Badge variant="success">
                                                Connected
                                            </Badge>
                                        </>
                                    ) : (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            disabled={busy}
                                            onClick={aiSearchSetup.open}
                                        >
                                            Set up
                                        </Button>
                                    )
                                }
                            />
                            <Separator />
                        </>
                    )}
                {showKeyInput && (
                    <Form onSubmit={logic.saveApiKey}>
                        <AdminRow title="OpenRouter API key">
                            <div className="flex w-full items-center gap-2">
                                <Input
                                    size="sm"
                                    type="password"
                                    required
                                    aria-label="OpenRouter API key"
                                    autoComplete="off"
                                    disabled={busy}
                                    value={state.apiKey}
                                    onChange={(event) =>
                                        logic.setApiKey(
                                            event.currentTarget.value,
                                        )
                                    }
                                />
                                {keySaved && (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        disabled={busy}
                                        onClick={() =>
                                            logic.setEditingKey(false)
                                        }
                                    >
                                        Cancel
                                    </Button>
                                )}
                                <Button
                                    type="submit"
                                    variant="outline"
                                    size="sm"
                                    loading={savingKey}
                                    disabled={busy || !state.apiKey.trim()}
                                >
                                    Save
                                </Button>
                            </div>
                        </AdminRow>
                    </Form>
                )}
                {settings && !showKeyInput && (
                    <AdminRow
                        title="OpenRouter API key"
                        description={
                            settings.editable
                                ? undefined
                                : 'Managed by this deployment.'
                        }
                        value={
                            <>
                                <Badge
                                    variant={keySaved ? 'success' : 'secondary'}
                                >
                                    {keySaved ? 'Saved' : 'Not set'}
                                </Badge>
                                {settings.editable && (
                                    <>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            loading={savingKey}
                                            disabled={busy}
                                            onClick={() =>
                                                void logic.removeApiKey()
                                            }
                                        >
                                            Remove
                                        </Button>
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            disabled={busy}
                                            onClick={() =>
                                                logic.setEditingKey(true)
                                            }
                                        >
                                            Replace
                                        </Button>
                                    </>
                                )}
                            </>
                        }
                    />
                )}
                {settings?.openRouter.restartRequired && settings.editable && (
                    <RestartRow
                        loading={restarting === 'ai'}
                        disabled={busy}
                        onRestart={() => void logic.restart('ai')}
                    />
                )}
            </AdminSection>

            <MemexAccountCard logic={memexAccount} />

            <AdminSection
                id="settings-instance-sign-in"
                actionNames={['sign-in']}
                error={error}
                notice={state.notice}
                title="Sign-in providers"
                description="The ways people can sign up and sign in to this instance."
            >
                {!settings && (
                    <UnloadedRow
                        title="Providers"
                        error={loadError}
                        onRetry={() => void logic.load()}
                    />
                )}
                {settings && loadError && (
                    <RefreshErrorRow
                        error={loadError}
                        onRetry={() => void logic.load()}
                    />
                )}
                {settings && (
                    <AdminRow
                        title="Email"
                        value={<Badge variant="success">Enabled</Badge>}
                    />
                )}
                {settings &&
                    SIGN_UP_PROVIDER_IDS.map((id) => {
                        const { label } = SIGN_UP_PROVIDERS[id]
                        const clientId = settings.signIn.clientIds[id]
                        const action = clientId ? 'Configure' : 'Enable'
                        return (
                            <Fragment key={id}>
                                <Separator />
                                <AdminRow
                                    title={label}
                                    description={
                                        settings.editable
                                            ? clientId &&
                                              `Client ID: ${clientId}`
                                            : 'Managed by this deployment.'
                                    }
                                    value={
                                        <>
                                            {clientId ? (
                                                <Badge variant="success">
                                                    Enabled
                                                </Badge>
                                            ) : (
                                                !settings.editable && (
                                                    <Badge variant="secondary">
                                                        Off
                                                    </Badge>
                                                )
                                            )}
                                            {settings.editable && (
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    aria-label={`${action} ${label}`}
                                                    disabled={busy}
                                                    onClick={() =>
                                                        logic.openConnection(id)
                                                    }
                                                >
                                                    {action}
                                                </Button>
                                            )}
                                        </>
                                    }
                                />
                            </Fragment>
                        )
                    })}
                {settings?.signIn.restartRequired && settings.editable && (
                    <RestartRow
                        loading={restarting === 'sign-in'}
                        disabled={busy}
                        onRestart={() => void logic.restart('sign-in')}
                    />
                )}
            </AdminSection>

            <ProviderCredentialsDialog
                connection={state.connection}
                logic={logic}
                publicOrigin={props.publicOrigin}
                clientId={state.connectionClientId}
                keyValue={state.connectionKey}
                hasConnection={
                    !!state.connection &&
                    !!settings?.signIn.clientIds[state.connection]
                }
                copiedCallback={state.copiedCallback}
                error={state.connectionError}
                verifyingCredentials={state.verifying}
                verifiedCredentials={false}
            />
            {aiSearchSetupState.open && (
                <AiSearchSetupDialog logic={aiSearchSetup} />
            )}
            <ConfirmationDialog logic={logic.plugins.confirmation} />
        </>
    )
}

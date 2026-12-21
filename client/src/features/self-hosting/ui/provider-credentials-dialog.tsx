import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import {
    Dialog,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogPanel,
    DialogPopup,
    DialogTitle,
} from '@/features/core/ui/coss/dialog'
import { Field, FieldLabel } from '@/features/core/ui/coss/field'
import { Form } from '@/features/core/ui/coss/form'
import { Input } from '@/features/core/ui/coss/input'
import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
} from '@/features/core/ui/coss/input-group'
import { Separator } from '@/features/core/ui/coss/separator'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { ExternalLinkIcon } from '@/features/icons'
import type { FormEvent } from 'react'
import {
    getProviderCallbackUrl,
    SIGN_UP_PROVIDERS,
    type SignUpProvider,
} from './sign-up-providers'

export type SetupConnection = 'social' | SignUpProvider

/** The actions of the dialog; first-run setup and the Admin settings each have their own. */
export type ProviderCredentialsActions = {
    requestCloseConnection: () => Promise<void>
    saveConnection: (event: FormEvent<HTMLFormElement>) => void
    copyCallback: (callbackUrl: string) => Promise<void>
    setConnectionClientId: (clientId: string) => void
    setConnectionKey: (key: string) => void
    verifyCredentials: () => void
    removeConnection: () => void
}

export function ProviderCredentialsDialog({
    connection,
    logic,
    publicOrigin,
    clientId,
    keyValue,
    hasConnection,
    copiedCallback,
    error,
    verifyingCredentials,
    verifiedCredentials,
}: {
    connection: SetupConnection | null
    logic: ProviderCredentialsActions
    publicOrigin: string
    clientId: string
    keyValue: string
    hasConnection: boolean
    copiedCallback: boolean
    error: string | null
    verifyingCredentials: boolean
    verifiedCredentials: boolean
}) {
    const overlay = useOverlay({
        kind: 'dialog',
        isOpen: connection != null,
        onClose: logic.requestCloseConnection,
    })
    if (!connection) return null
    const provider =
        connection === 'social' ? null : SIGN_UP_PROVIDERS[connection]
    const callback = provider ? getProviderCallbackUrl(publicOrigin) : null
    const showVerify = provider != null

    return (
        <Dialog {...overlay.rootProps} {...overlay.modalProps}>
            <DialogPopup
                portalProps={overlay.portalProps}
                {...overlay.popupProps}
                {...overlay.focusProps}
                render={<Form onSubmit={logic.saveConnection} />}
            >
                <DialogHeader>
                    <DialogTitle>
                        {provider
                            ? `${provider.label} sign-up`
                            : 'Memex Social API'}
                    </DialogTitle>
                    {!provider && (
                        <DialogDescription>
                            Enter the Memex Social API key for this instance.
                        </DialogDescription>
                    )}
                </DialogHeader>
                <DialogPanel>
                    <div className="flex flex-col gap-4">
                        {error && (
                            <Alert variant="error">
                                <AlertDescription>{error}</AlertDescription>
                            </Alert>
                        )}
                        {verifiedCredentials && (
                            <Alert variant="success">
                                <AlertDescription>
                                    Credentials verified.
                                </AlertDescription>
                            </Alert>
                        )}
                        {provider && callback && (
                            <section className="flex flex-col gap-2">
                                <h3 className="m-0 text-base font-semibold">
                                    Step 1. Add the callback URL to{' '}
                                    {provider.label} OAuth
                                </h3>
                                <p className="m-0 text-sm text-muted-foreground">
                                    {provider.instructions}
                                </p>
                                <div className="flex flex-wrap gap-2">
                                    <Button
                                        size="sm"
                                        variant="link"
                                        render={
                                            <a
                                                href={provider.settingsUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                aria-label="Provider settings"
                                            />
                                        }
                                    >
                                        Provider settings
                                        <ExternalLinkIcon aria-hidden="true" />
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="link"
                                        render={
                                            <a
                                                href={provider.docsUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                aria-label="Documentation"
                                            />
                                        }
                                    >
                                        Documentation
                                        <ExternalLinkIcon aria-hidden="true" />
                                    </Button>
                                </div>
                                <InputGroup>
                                    <InputGroupInput
                                        readOnly
                                        value={callback}
                                        aria-label="Callback URL"
                                    />
                                    <InputGroupAddon align="inline-end">
                                        <Button
                                            type="button"
                                            size="xs"
                                            variant="secondary"
                                            onClick={() =>
                                                logic.copyCallback(callback)
                                            }
                                        >
                                            {copiedCallback ? 'Copied' : 'Copy'}
                                        </Button>
                                    </InputGroupAddon>
                                </InputGroup>
                            </section>
                        )}
                        {provider && <Separator />}
                        <section className="flex flex-col gap-2">
                            {provider && (
                                <h3 className="m-0 text-base font-semibold">
                                    Step 2. Get OAuth keys from {provider.label}
                                </h3>
                            )}
                            {provider && (
                                <Field>
                                    <FieldLabel>Client ID</FieldLabel>
                                    <Input
                                        required
                                        autoComplete="off"
                                        disabled={verifyingCredentials}
                                        value={clientId}
                                        onChange={(event) =>
                                            logic.setConnectionClientId(
                                                event.currentTarget.value,
                                            )
                                        }
                                    />
                                </Field>
                            )}
                            <Field>
                                <FieldLabel>
                                    {provider
                                        ? 'Client secret'
                                        : 'Memex Social API key'}
                                </FieldLabel>
                                <Input
                                    required
                                    type="password"
                                    autoComplete="off"
                                    disabled={verifyingCredentials}
                                    value={keyValue}
                                    onChange={(event) =>
                                        logic.setConnectionKey(
                                            event.currentTarget.value,
                                        )
                                    }
                                />
                            </Field>
                        </section>
                    </div>
                </DialogPanel>
                <DialogFooter
                    className={showVerify ? 'flex-col sm:flex-col' : undefined}
                >
                    {showVerify ? (
                        <>
                            <Button
                                className="w-full"
                                type="button"
                                onClick={logic.verifyCredentials}
                                loading={verifyingCredentials}
                                disabled={
                                    verifiedCredentials ||
                                    !clientId.trim() ||
                                    !keyValue.trim()
                                }
                            >
                                {verifiedCredentials
                                    ? 'Verified'
                                    : 'Verify credentials'}
                            </Button>
                            {hasConnection && (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    disabled={verifyingCredentials}
                                    onClick={logic.removeConnection}
                                >
                                    Remove credentials
                                </Button>
                            )}
                        </>
                    ) : (
                        <>
                            {hasConnection && (
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={logic.removeConnection}
                                >
                                    Remove
                                </Button>
                            )}
                            <Button
                                type="submit"
                                disabled={
                                    !keyValue.trim() ||
                                    (!!provider && !clientId.trim())
                                }
                            >
                                Save
                            </Button>
                        </>
                    )}
                </DialogFooter>
            </DialogPopup>
        </Dialog>
    )
}

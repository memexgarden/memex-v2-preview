import type { ComponentProps, ReactNode } from 'react'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { ConfirmationDialog } from '@/features/core/ui/components/confirmation-dialog'
import { Badge } from '@/features/core/ui/coss/badge'
import { Field, FieldLabel } from '@/features/core/ui/coss/field'
import { Form } from '@/features/core/ui/coss/form'
import { Input } from '@/features/core/ui/coss/input'
import Icon from '@/features/icons/icon'
import { MailIcon, ZapIcon } from '@/features/icons'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { useUIContext } from '@/ui-scripts/context-provider'
import { FullPageLoadingFallback } from '@/features/auth/ui/full-page-loading'
import {
    PreviousButton,
    StepLayout,
    renderAnimatedQuestionTitle,
} from '../step-layout'
import { InstanceSetupLogic, type SetupStep } from './logic'
import { EMBED_MODEL } from '@app/common/features/search/embedding-model'
import { SetupContentTypes } from './content-types'
import { ProviderCredentialsDialog } from '@/features/self-hosting/ui/provider-credentials-dialog'
import {
    SIGN_UP_PROVIDERS,
    SIGN_UP_PROVIDER_ICONS,
    SIGN_UP_PROVIDER_IDS,
} from '@/features/self-hosting/ui/sign-up-providers'

const TITLES: Record<SetupStep, string> = {
    'ai-search': 'Set up AI Search',
    'content-types': 'Enable content types',
    'sign-up-providers': 'Sign-up providers',
}

function SetupInput({
    name,
    label,
    values,
    setValue,
    ...props
}: ComponentProps<typeof Input> & {
    name: string
    label: string
    values: Record<string, string>
    setValue: InstanceSetupLogic['setValue']
}) {
    return (
        <Field name={name}>
            <FieldLabel>{label}</FieldLabel>
            <Input
                {...props}
                value={values[name] ?? ''}
                onChange={(event) => setValue(name, event.currentTarget.value)}
            />
        </Field>
    )
}

/**
 * On a self-hosted instance whose setup is pending, its admin first sets up
 * AI search, content types and sign-up providers; everyone else, and the
 * admin afterwards, gets `children`: the personal get-started steps.
 */
export function InstanceSetupGate({ children }: { children: ReactNode }) {
    const { bgModules, services, globalLogic } = useUIContext()
    const { user, hasAuthSession } = useLogicState(globalLogic)
    const { logic, state } = useLogic({
        LogicClass: InstanceSetupLogic,
        deps: { bgModules, adminUpdate: services.adminUpdate },
        inputs: { userId: user?.id ?? null, hasAuthSession },
    })
    const { phase, step, values, isMobile, submitting } = state

    if (phase === 'personal') return children
    if (phase === 'checking' && !state.error) {
        return <FullPageLoadingFallback />
    }

    const activeProvider =
        state.connection && state.connection !== 'social'
            ? SIGN_UP_PROVIDERS[state.connection]
            : null
    const error = state.error && (
        <Alert variant="error" role="alert">
            <AlertDescription>{state.error}</AlertDescription>
        </Alert>
    )

    if (phase === 'checking') {
        return (
            <StepLayout
                mobile={isMobile}
                prompt={renderAnimatedQuestionTitle(
                    'Set up your Memex instance',
                    isMobile,
                )}
                action={
                    <Button type="button" onClick={logic.retry}>
                        Try again
                    </Button>
                }
            >
                {error}
            </StepLayout>
        )
    }

    if (phase === 'restarting') {
        return (
            <StepLayout
                mobile={isMobile}
                prompt={renderAnimatedQuestionTitle(
                    'Applying your setup',
                    isMobile,
                )}
            >
                <div className="flex min-w-0 flex-col gap-4">
                    {error ?? (
                        <>
                            <Spinner aria-label="Restarting Memex" />
                            <p
                                className="m-0 text-sm text-muted-foreground"
                                role="status"
                            >
                                Memex restarts its services with your settings.
                                This takes a minute.
                            </p>
                        </>
                    )}
                </div>
            </StepLayout>
        )
    }

    return (
        <>
            <Form onSubmit={logic.submit}>
                <StepLayout
                    mobile={isMobile}
                    prompt={renderAnimatedQuestionTitle(TITLES[step], isMobile)}
                    headerAction={
                        step === 'content-types' && (
                            <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="bg-warning text-black hover:bg-warning/90 data-pressed:bg-warning/80"
                                onClick={() => logic.openConnection('social')}
                            >
                                <ZapIcon aria-hidden="true" />
                                {values.socialProviderKey
                                    ? 'Manage API key'
                                    : 'Upgrade'}
                            </Button>
                        )
                    }
                    previous={
                        step !== 'ai-search' && !submitting ? (
                            <PreviousButton
                                mobile={isMobile}
                                onClick={logic.previous}
                            />
                        ) : null
                    }
                    action={
                        <Button type="submit" loading={submitting}>
                            Continue
                        </Button>
                    }
                >
                    <div className="flex min-w-0 flex-col gap-4">
                        {!state.connection && error}
                        {step === 'ai-search' && (
                            <>
                                <p className="m-0 text-sm text-muted-foreground">
                                    Full-text search comes with Memex. AI search
                                    uses embeddings from{' '}
                                    <a
                                        href={`https://openrouter.ai/${EMBED_MODEL}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="underline"
                                    >
                                        Google Gemini Embedding 2
                                    </a>
                                    .
                                </p>
                                <SetupInput
                                    values={values}
                                    setValue={logic.setValue}
                                    name="openRouterApiKey"
                                    label="OpenRouter API key (optional)"
                                    type="password"
                                    autoComplete="off"
                                />
                            </>
                        )}
                        {step === 'content-types' && <SetupContentTypes />}
                        {step === 'sign-up-providers' && (
                            <ul className="m-0 list-none divide-y p-0 text-sm">
                                <li className="flex items-center justify-between gap-2 py-2">
                                    <span className="flex items-center gap-2">
                                        <MailIcon
                                            size={16}
                                            aria-hidden="true"
                                        />
                                        Email
                                    </span>
                                    <Badge variant="success">Enabled</Badge>
                                </li>
                                {SIGN_UP_PROVIDER_IDS.map((id) => {
                                    const provider = SIGN_UP_PROVIDERS[id]
                                    const enabled = !!(
                                        values[provider.clientId] &&
                                        values[provider.secret]
                                    )
                                    const action = enabled
                                        ? 'Configure'
                                        : 'Enable'
                                    return (
                                        <li
                                            key={id}
                                            className="flex flex-wrap items-center justify-between gap-2 py-2"
                                        >
                                            <span className="flex items-center gap-2">
                                                <Icon
                                                    icon={
                                                        SIGN_UP_PROVIDER_ICONS[
                                                            id
                                                        ]
                                                    }
                                                    size={16}
                                                    originalImage={
                                                        id === 'google'
                                                    }
                                                />
                                                {provider.label}
                                            </span>
                                            <div className="flex items-center gap-2">
                                                {enabled && (
                                                    <Badge variant="success">
                                                        Verified
                                                    </Badge>
                                                )}
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="outline"
                                                    aria-label={`${action} ${provider.label}`}
                                                    disabled={submitting}
                                                    onClick={() =>
                                                        logic.openConnection(id)
                                                    }
                                                >
                                                    {action}
                                                </Button>
                                            </div>
                                        </li>
                                    )
                                })}
                            </ul>
                        )}
                    </div>
                </StepLayout>
            </Form>
            <ProviderCredentialsDialog
                connection={state.connection}
                logic={logic}
                publicOrigin={state.publicOrigin}
                clientId={state.connectionClientId}
                keyValue={state.connectionKey}
                hasConnection={
                    !!values[activeProvider?.secret ?? 'socialProviderKey']
                }
                copiedCallback={state.copiedCallback}
                error={state.error}
                verifyingCredentials={state.verifyingCredentials}
                verifiedCredentials={state.verifiedCredentials}
            />
            <ConfirmationDialog logic={logic.plugins.confirmation} />
        </>
    )
}

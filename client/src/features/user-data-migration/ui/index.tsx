import { CardTitle } from '@/features/core/ui/coss/card'
import { CardPanel } from '@/features/core/ui/coss/card'
import { Input } from '@/features/core/ui/coss/input'
import { Separator } from '@/features/core/ui/coss/separator'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { Alert } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Card } from '@/features/core/ui/coss/card'
import { Empty } from '@/features/core/ui/coss/empty'

import { useId, type ComponentType } from 'react'

import { useNavigate } from 'react-router-dom'

import { useLogic } from '@/features/core/logic/use-logic'
import type { OptionsContextType } from '@/options-script/types'
import { MigrationWizardLogic } from './migration-wizard-logic'

export default function MigrationPage({
    context,
    AuthPage,
}: {
    context: OptionsContextType
    AuthPage: ComponentType<
        OptionsContextType & {
            embedded: boolean
            title: string
            oauthRedirectTo: string
            skipTutorialRedirect: boolean
            disableSuccessState: boolean
            onSuccess: () => void
        }
    >
}) {
    const navigate = useNavigate()
    const emailId = useId()
    const passwordId = useId()
    const { logic, state } = useLogic({
        LogicClass: MigrationWizardLogic,
        deps: {
            services: context.services,
            globalLogic: context.globalLogic,
            bgModules: context.bgModules,
            storage: context.storage,
        },
        inputs: {
            navigate,
            events: context.events,
            uiCapabilities: context.uiCapabilities,
            shadowRoot: context.shadowRoot,
        },
    })

    const title =
        state.step === 'v1-auth' || state.step === 'v1-checking'
            ? 'Sign in to Memex V1'
            : state.step === 'v2-auth'
              ? 'Choose your Memex account'
              : state.step === 'v2-correction'
                ? 'Use the linked Memex account'
                : state.step === 'confirmation'
                  ? 'Your migration is running'
                  : state.step === 'error'
                    ? 'Migration unavailable'
                    : 'Preparing your migration'

    return (
        <main
            className={cn(
                'min-h-screen flex items-center justify-center py-8 px-6 relative isolate overflow-hidden text-foreground',
                undefined,
            )}
        >
            <div />
            <section
                className={cn(
                    'w-full max-w-5xl grid grid-cols-1 md:grid-cols-2 gap-8 items-center relative z-1',
                    undefined,
                )}
            >
                <div className={cn('flex flex-col gap-4', undefined)}>
                    <p
                        className={cn(
                            undefined,
                            'text-muted-foreground',
                            'text-sm',
                        )}
                    >
                        V1 → V2 migration
                    </p>
                    <h1
                        className={cn(
                            undefined,
                            'text-foreground',
                            'text-xl font-semibold',
                        )}
                    >
                        {title}
                    </h1>
                    <p
                        className={cn(
                            undefined,
                            'text-muted-foreground',
                            'text-sm',
                        )}
                    >
                        {state.step === 'confirmation'
                            ? 'You can continue using Memex while your V1 data is copied.'
                            : 'First verify the V1 account you want to move, then sign in or create the V2 account that should receive it.'}
                    </p>
                </div>
                <Card aria-live="polite" className={cn('min-w-0', undefined)}>
                    <CardPanel>
                        {(state.step === 'loading' ||
                            state.step === 'v1-checking' ||
                            state.step === 'starting') && (
                            <Empty className={cn('min-h-64', undefined)}>
                                <Spinner
                                    role="status"
                                    aria-label="Loading migration"
                                />
                                <CardTitle render={<h2 />}>
                                    {state.step === 'starting'
                                        ? 'Starting migration…'
                                        : 'Checking your accounts…'}
                                </CardTitle>
                            </Empty>
                        )}
                        {state.step === 'v1-auth' && (
                            <form
                                onSubmit={(event) => {
                                    event.preventDefault()
                                    void logic.signInV1WithEmail()
                                }}
                                className={cn('flex flex-col gap-4', undefined)}
                            >
                                <CardTitle render={<h2 />}>
                                    Log in to your V1 account
                                </CardTitle>
                                <p
                                    className={cn(
                                        undefined,
                                        'text-muted-foreground',
                                        'text-sm',
                                    )}
                                >
                                    Use the same Google account or email and
                                    password you used in Memex V1.
                                </p>
                                <Button
                                    type="button"
                                    onClick={() =>
                                        void logic.signInV1WithGoogle()
                                    }
                                    className={cn('w-full', undefined)}
                                    variant={'outline'}
                                >
                                    {'Continue with Google'}
                                </Button>
                                <Separator>
                                    <span>or</span>
                                </Separator>
                                <div
                                    className={cn(
                                        'flex flex-col gap-2',
                                        undefined,
                                    )}
                                >
                                    <label htmlFor={emailId}>Email</label>
                                    <Input
                                        onKeyDown={(event) => {
                                            event.stopPropagation()
                                            event.nativeEvent.stopImmediatePropagation()
                                        }}
                                        onKeyUp={(event) => {
                                            event.stopPropagation()
                                            event.nativeEvent.stopImmediatePropagation()
                                        }}
                                        onKeyPress={(event) => {
                                            event.stopPropagation()
                                            event.nativeEvent.stopImmediatePropagation()
                                        }}
                                        onClick={(event) =>
                                            event.stopPropagation()
                                        }
                                        id={emailId}
                                        type="email"
                                        value={state.email}
                                        onChange={(event) =>
                                            logic.setEmail(event.target.value)
                                        }
                                        autoComplete="email"
                                    />
                                </div>
                                <div
                                    className={cn(
                                        'flex flex-col gap-2',
                                        undefined,
                                    )}
                                >
                                    <label htmlFor={passwordId}>Password</label>
                                    <Input
                                        onKeyDown={(event) => {
                                            event.stopPropagation()
                                            event.nativeEvent.stopImmediatePropagation()
                                        }}
                                        onKeyUp={(event) => {
                                            event.stopPropagation()
                                            event.nativeEvent.stopImmediatePropagation()
                                        }}
                                        onKeyPress={(event) => {
                                            event.stopPropagation()
                                            event.nativeEvent.stopImmediatePropagation()
                                        }}
                                        onClick={(event) =>
                                            event.stopPropagation()
                                        }
                                        id={passwordId}
                                        type="password"
                                        value={state.password}
                                        onChange={(event) =>
                                            logic.setPassword(
                                                event.target.value,
                                            )
                                        }
                                        autoComplete="current-password"
                                    />
                                </div>
                                {state.transitionError && (
                                    <Alert variant={'error'}>
                                        {state.transitionError}
                                    </Alert>
                                )}
                                <Button type="submit" variant={'default'}>
                                    {'Continue'}
                                </Button>
                            </form>
                        )}
                        {state.step === 'v2-auth' && (
                            <AuthPage
                                {...context}
                                embedded
                                title="Log in or sign up for Memex"
                                oauthRedirectTo={`${window.location.origin}/migrate`}
                                skipTutorialRedirect
                                disableSuccessState
                                onSuccess={() =>
                                    void logic.handleV2AuthSuccess()
                                }
                            />
                        )}
                        {state.step === 'v2-correction' && (
                            <Empty className={cn('min-h-64', undefined)}>
                                <CardTitle render={<h2 />}>
                                    This V1 account is already linked
                                </CardTitle>
                                <p
                                    className={cn(
                                        undefined,
                                        'text-muted-foreground',
                                        'text-sm',
                                    )}
                                >
                                    Sign in to the V2 account that originally
                                    started this migration. The link cannot be
                                    changed.
                                </p>
                                {state.transitionError && (
                                    <Alert variant={'error'}>
                                        {state.transitionError}
                                    </Alert>
                                )}
                                <Button
                                    onClick={() =>
                                        void logic.signOutWrongV2Account()
                                    }
                                    variant={'default'}
                                >
                                    {'Sign in with a different account'}
                                </Button>
                            </Empty>
                        )}
                        {state.step === 'confirmation' && (
                            <Empty className={cn('min-h-64', undefined)}>
                                <span aria-hidden="true">✓</span>
                                <CardTitle render={<h2 />}>
                                    Everything is set
                                </CardTitle>
                                <p
                                    className={cn(
                                        undefined,
                                        'text-muted-foreground',
                                        'text-sm',
                                    )}
                                >
                                    Your migration may take several hours.
                                    Please stop changing data in Memex V1 now;
                                    changes made after the final migration
                                    cutoff will not be copied.
                                </p>
                                <Button
                                    onClick={() =>
                                        void logic.continueToProduct()
                                    }
                                    variant={'default'}
                                >
                                    {'Continue to Memex'}
                                </Button>
                            </Empty>
                        )}
                        {state.step === 'error' && (
                            <Empty className={cn('min-h-64', undefined)}>
                                <CardTitle render={<h2 />}>
                                    We couldn’t prepare the migration
                                </CardTitle>
                                <p
                                    className={cn(
                                        undefined,
                                        'text-muted-foreground',
                                        'text-sm',
                                    )}
                                >
                                    {state.transitionError}
                                </p>
                                <Button
                                    onClick={logic.retry}
                                    variant={'default'}
                                >
                                    {'Try again'}
                                </Button>
                            </Empty>
                        )}
                    </CardPanel>
                </Card>
            </section>
        </main>
    )
}

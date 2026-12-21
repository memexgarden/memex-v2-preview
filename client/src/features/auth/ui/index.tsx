import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { ReactNode } from 'react'

import type { IconKeys } from '@/features/icons/types'
import { Separator } from '@/features/core/ui/coss/separator'
import { Field, FieldLabel } from '@/features/core/ui/coss/field'
import { Input } from '@/features/core/ui/coss/input'
import { Alert } from '@/features/core/ui/coss/alert'
import { Spinner } from '@/features/core/ui/coss/spinner'
import Icon from '@/features/icons/icon'
import { Button } from '@/features/core/ui/coss/button'

import { useLogic } from '@/features/core/logic/use-logic'
import { AuthPanel } from './auth-panel'
import { AuthPageLogic } from './logic'
import { AuthPageLogicDependencies } from './logic-types'
import { CircleHelpIcon, MailIcon } from '@/features/icons'
import {
    DEFAULT_OAUTH_PROVIDERS,
    OAUTH_PROVIDER_CONFIG,
    type AuthPageOAuthProvider,
} from './oauth-provider-config'
export interface AuthPageProps extends AuthPageLogicDependencies {
    logger: LoggerServiceInterface
    logoSrc?: string
    logoShape?: 'default' | 'avatar'
    title?: string
    embedded?: boolean
    /** Inside the setup dialog of a self-hosted instance, which is the card around the page. */
    framed?: boolean
    onHelpClick?: (anchor: Element) => void | Promise<void>
    oauthProviders?: AuthPageOAuthProvider[]
    themePreferenceControl?: ReactNode
    /** Card footer that switches the instance inside the mobile shell; renders nothing elsewhere. */
    instanceSelection?: ReactNode
}
export function AuthPage(props: AuthPageProps) {
    const { logger, ...logicInputs } = props
    const { logic, state } = useLogic({
        LogicClass: AuthPageLogic,
        deps: { services: { logger } },
        inputs: logicInputs,
    })

    const oauthProviders = props.oauthProviders ?? DEFAULT_OAUTH_PROVIDERS
    const isInitializing =
        state.initializeState === 'pristine' ||
        state.initializeState === 'running'
    const isLoggingIn = state.signInState === 'running' && !state.success
    const isLoading =
        state.isLoading ||
        isLoggingIn ||
        state.resetPasswordState === 'running' ||
        state.oauthState === 'running'
    const hasPairing = Boolean(
        state.chatgptPairing || state.claudePairing || state.grokPairing,
    )
    const isSignupMode = state.mode === 'signup'
    const isLoginMode = state.mode === 'login'
    const isRecoveryMode = state.mode === 'recovery'
    const isCreateAdminMode = state.mode === 'create-admin'
    const isSignupOnlyMode = state.isConvertingAnonymousUser
    const hasCustomTitle = Boolean(props.title?.trim())
    const shouldShowPasswordConfirmation =
        isSignupMode || isRecoveryMode || isCreateAdminMode
    const visibleOAuthProviders = [
        ...oauthProviders.filter(
            (providerId) => providerId === 'google' || providerId === 'twitter',
        ),
        ...oauthProviders.filter(
            (providerId) => providerId !== 'google' && providerId !== 'twitter',
        ),
    ]
    const pairingProviderIcon: IconKeys | null = state.chatgptPairing
        ? OAUTH_PROVIDER_CONFIG.chatgpt.icon
        : state.claudePairing
          ? OAUTH_PROVIDER_CONFIG.claude.icon
          : state.grokPairing
            ? OAUTH_PROVIDER_CONFIG.grok.icon
            : null
    const isEmailFormVisible =
        state.isEmailFormOpen ||
        isRecoveryMode ||
        state.mode === 'forgot-password' ||
        isSignupOnlyMode ||
        visibleOAuthProviders.length === 0
    const passwordsDoNotMatch =
        shouldShowPasswordConfirmation &&
        state.passwordConfirm.length > 0 &&
        state.password !== state.passwordConfirm
    const isLoginOrSignupText = (text: string) =>
        /\b(login|logging in|log in|signup|sign up)\b/i.test(text)
    const renderLoginSignupText = (text: string) => {
        if (!isLoginOrSignupText(text)) {
            return text
        }
        return <span>{text}</span>
    }
    const renderOAuthProviderButton = (
        providerId: AuthPageOAuthProvider,
        delay: number,
    ) => {
        const providerConfig = OAUTH_PROVIDER_CONFIG[providerId]
        const label = isSignupMode
            ? providerConfig.signupLabel
            : providerConfig.label
        return (
            <Button
                key={providerId}
                onClick={() => logic.signInWithOAuth(providerId)}
                loading={state.pendingOAuthProvider === providerId}
                disabled={
                    isLoading && state.pendingOAuthProvider !== providerId
                }
                aria-label={label}
                title={label}
                variant="outline"
                size="xl"
                className="w-full"
            >
                <Icon icon={providerConfig.icon} size={20} />
            </Button>
        )
    }
    const loadingTitle = isLoggingIn
        ? isRecoveryMode
            ? 'Updating password'
            : isCreateAdminMode
              ? 'Creating admin account'
              : isSignupOnlyMode
                ? 'Signing up'
                : 'Logging in'
        : state.preflightStage === 'completing-existing-session'
          ? 'Finishing sign-in...'
          : state.migrationState === 'migrating'
            ? 'Migrating to new system...'
            : state.preflightStage === 'syncing-extension'
              ? 'Checking for extension session...'
              : null
    const loadingSubtitle =
        state.migrationState === 'migrating'
            ? 'This may take a moment as we set up your account'
            : null
    if (
        !hasPairing &&
        isInitializing &&
        state.preflightStage === 'checking-auth'
    ) {
        return (
            <div
                className={
                    props.embedded
                        ? 'relative flex items-center justify-center'
                        : 'relative flex min-h-dvh w-full items-center justify-center p-4'
                }
            >
                {!props.embedded && <div />}
                <div className="flex flex-col items-center justify-center gap-2 p-6">
                    <Spinner role="status" aria-label="Loading" />
                    <div className="">
                        <h1>Finishing sign-in...</h1>
                    </div>
                </div>
            </div>
        )
    }
    if (
        !hasPairing &&
        (isInitializing || isLoggingIn || state.migrationState === 'migrating')
    ) {
        return (
            <div
                className={
                    props.embedded
                        ? 'relative flex items-center justify-center'
                        : 'relative flex min-h-dvh w-full items-center justify-center p-4'
                }
            >
                {!props.embedded && <div />}
                <div className="flex flex-col items-center justify-center gap-2 p-6">
                    <Spinner role="status" aria-label="Loading" />
                    {loadingTitle && (
                        <div className="">
                            <h1>{renderLoginSignupText(loadingTitle)}</h1>
                        </div>
                    )}
                    {loadingSubtitle && (
                        <div className="">
                            <div>{loadingSubtitle}</div>
                        </div>
                    )}
                </div>
            </div>
        )
    }
    return (
        <div
            className={
                props.embedded
                    ? 'relative flex items-center justify-center'
                    : props.framed
                      ? 'relative w-full'
                      : 'relative flex min-h-dvh w-full items-center justify-center p-4'
            }
        >
            {!props.embedded && <div />}
            <AuthPanel
                framed={props.framed}
                icon={pairingProviderIcon}
                logoSrc={props.logoSrc}
                logoShape={props.logoShape}
                title={
                    state.chatgptPairing
                        ? 'Connect ChatGPT'
                        : state.claudePairing
                          ? 'Connect Claude'
                          : state.grokPairing
                            ? 'Connect Grok'
                            : state.success
                              ? isRecoveryMode
                                  ? 'Password updated'
                                  : isSignupOnlyMode
                                    ? 'Sign up successful'
                                    : 'Login successful'
                              : isCreateAdminMode
                                ? 'Create your admin account'
                                : isSignupOnlyMode
                                  ? 'Sign up to keep your notes'
                                  : isRecoveryMode
                                    ? 'Update password'
                                    : state.mode === 'forgot-password'
                                      ? 'Reset password'
                                      : state.mode === 'signup'
                                        ? 'Welcome to Memex'
                                        : 'Welcome to Memex'
                }
                description={
                    hasPairing
                        ? null
                        : state.success
                          ? isRecoveryMode
                              ? 'Your password has been updated.'
                              : 'You can close this window.'
                          : isCreateAdminMode
                            ? 'This account manages your Memex instance.'
                            : isRecoveryMode
                              ? 'Enter a new password for your account.'
                              : state.mode === 'forgot-password'
                                ? 'Enter your email to receive a reset link.'
                                : state.mode === 'signup'
                                  ? 'Signup or Login'
                                  : 'Signup or Login'
                }
                footer={
                    !hasPairing && !state.success && props.instanceSelection
                }
            >
                {state.error && (
                    <div className="">
                        <Alert role="alert" aria-live="polite" variant="error">
                            {state.error}
                        </Alert>
                    </div>
                )}

                {state.chatgptPairing ? (
                    <>
                        {state.chatgptPairing.userCode ? (
                            <>
                                <strong className="py-4 text-center font-mono text-3xl tracking-widest">
                                    {state.chatgptPairing.userCode}
                                </strong>
                                <Button
                                    onClick={logic.copyChatgptCodeAndOpen}
                                    disabled={
                                        !state.chatgptPairing.verificationUrl ||
                                        state.chatgptPairing.status ===
                                            'completed'
                                    }
                                    variant="default"
                                >
                                    {'Copy code & open ChatGPT'}
                                </Button>
                            </>
                        ) : [
                              'pending',
                              'waiting_for_user',
                              'completed',
                          ].includes(state.chatgptPairing.status) ? (
                            <>
                                <div
                                    role="status"
                                    className="flex w-full justify-center"
                                >
                                    <Spinner
                                        role="status"
                                        aria-label="Loading"
                                    />
                                </div>
                            </>
                        ) : null}
                        <Button
                            onClick={logic.cancelChatgptLogin}
                            variant="outline"
                        >
                            {'Back to sign-in'}
                        </Button>
                    </>
                ) : state.claudePairing ? (
                    <>
                        {state.claudePairing.verificationUrl &&
                        !state.claudePairing.codeSubmitted &&
                        state.submitCodeState !== 'success' ? (
                            <>
                                <div className="text-base font-semibold">
                                    Step 1
                                </div>
                                <Button
                                    onClick={logic.openClaudeLogin}
                                    variant="default"
                                >
                                    {'Open Claude'}
                                </Button>
                                <div className="mt-4 text-base font-semibold">
                                    Step 2
                                </div>
                                <Input
                                    type="text"
                                    placeholder="Paste code from Claude"
                                    className="mb-4"
                                    aria-label="Claude authorization code"
                                    value={state.claudeAuthorizationCode}
                                    disabled={
                                        state.submitCodeState === 'running'
                                    }
                                    onChange={(event) =>
                                        logic.setClaudeAuthorizationCode(
                                            event.target.value,
                                        )
                                    }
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
                                    onClick={(event) => event.stopPropagation()}
                                />
                                {state.claudeAuthorizationCode.trim() && (
                                    <Button
                                        onClick={
                                            logic.submitClaudeAuthorizationCode
                                        }
                                        loading={
                                            state.submitCodeState === 'running'
                                        }
                                        disabled={
                                            !state.claudeAuthorizationCode.trim() ||
                                            state.submitCodeState === 'running'
                                        }
                                        variant="default"
                                    >
                                        {state.submitCodeState === 'running'
                                            ? 'Confirming…'
                                            : 'Continue'}
                                    </Button>
                                )}
                            </>
                        ) : [
                              'pending',
                              'waiting_for_user',
                              'completed',
                          ].includes(state.claudePairing.status) ? (
                            <>
                                <div
                                    role="status"
                                    className="flex w-full justify-center"
                                >
                                    <Spinner
                                        role="status"
                                        aria-label="Loading"
                                    />
                                </div>
                            </>
                        ) : null}
                        <Button
                            onClick={logic.cancelClaudeLogin}
                            variant="outline"
                        >
                            {'Back to sign-in'}
                        </Button>
                    </>
                ) : state.grokPairing ? (
                    <>
                        {state.grokPairing.userCode ? (
                            <>
                                <strong className="py-4 text-center font-mono text-3xl tracking-widest">
                                    {state.grokPairing.userCode}
                                </strong>
                                <Button
                                    onClick={logic.copyGrokCodeAndOpen}
                                    disabled={
                                        !state.grokPairing.verificationUrl ||
                                        state.grokPairing.status === 'completed'
                                    }
                                    variant="default"
                                >
                                    {'Copy code & open Grok'}
                                </Button>
                            </>
                        ) : [
                              'pending',
                              'waiting_for_user',
                              'completed',
                          ].includes(state.grokPairing.status) ? (
                            <>
                                <div
                                    role="status"
                                    className="flex w-full justify-center"
                                >
                                    <Spinner
                                        role="status"
                                        aria-label="Loading"
                                    />
                                </div>
                            </>
                        ) : null}
                        <Button
                            onClick={logic.cancelGrokLogin}
                            variant="outline"
                        >
                            {'Back to sign-in'}
                        </Button>
                    </>
                ) : state.success ? (
                    <div className="">
                        <span></span>
                    </div>
                ) : state.passwordResetSent ? (
                    <>
                        <div className="">
                            <Alert
                                role="status"
                                aria-live="polite"
                                variant="warning"
                            >
                                Reset link sent! Please check your email.
                            </Alert>
                        </div>
                        <div className="">
                            <Button
                                onClick={() => logic.setMode('login')}
                                aria-label="Back to Login"
                                variant="outline"
                            >
                                {renderLoginSignupText('Back to Login')}
                            </Button>
                        </div>
                    </>
                ) : (
                    <>
                        {!isRecoveryMode &&
                            !isCreateAdminMode &&
                            state.mode !== 'forgot-password' && (
                                <div className="grid w-full grid-cols-3 gap-2">
                                    {visibleOAuthProviders.map(
                                        (providerId, index) =>
                                            renderOAuthProviderButton(
                                                providerId,
                                                150 + index * 40,
                                            ),
                                    )}
                                    {
                                        <Button
                                            onClick={logic.openEmailForm}
                                            aria-label="Continue with email"
                                            title="Continue with email"
                                            variant="outline"
                                            size="xl"
                                            className="w-full"
                                        >
                                            <MailIcon className="shrink-0 size-5.5 text-foreground opacity-100" />
                                        </Button>
                                    }
                                </div>
                            )}

                        {(isLoginMode || isSignupMode) &&
                            isEmailFormVisible &&
                            visibleOAuthProviders.length > 0 && (
                                <div className="">
                                    <div className="flex items-center gap-2 my-1.5">
                                        <Separator className="flex-1 w-auto" />
                                        OR
                                        <Separator className="flex-1 w-auto" />
                                    </div>
                                </div>
                            )}

                        {isEmailFormVisible && (
                            <form
                                onSubmit={(e) => {
                                    e.preventDefault()
                                    logic.submitEmailForm()
                                }}
                                className="flex w-full flex-col gap-4"
                            >
                                {!isRecoveryMode && (
                                    <Field name="email">
                                        <FieldLabel>Email</FieldLabel>
                                        <Input
                                            type="email"
                                            placeholder="Email"
                                            aria-label="Email"
                                            value={state.email}
                                            onChange={(event) =>
                                                logic.setEmail(
                                                    event.target.value,
                                                )
                                            }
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
                                        />
                                    </Field>
                                )}
                                {state.mode !== 'forgot-password' && (
                                    <>
                                        <Field name="password">
                                            <div className="flex w-full items-center justify-between">
                                                <FieldLabel>
                                                    Password
                                                </FieldLabel>
                                                {state.mode === 'login' && (
                                                    <Button
                                                        type="button"
                                                        onClick={() =>
                                                            logic.setMode(
                                                                'forgot-password',
                                                            )
                                                        }
                                                        variant="ghost"
                                                        size="xs"
                                                    >
                                                        Forgot password?
                                                    </Button>
                                                )}
                                            </div>
                                            <Input
                                                type="password"
                                                placeholder="Password"
                                                aria-label="Password"
                                                value={state.password}
                                                onChange={(event) =>
                                                    logic.setPassword(
                                                        event.target.value,
                                                    )
                                                }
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
                                            />
                                        </Field>
                                        {shouldShowPasswordConfirmation && (
                                            <>
                                                <Field name="passwordConfirm">
                                                    <FieldLabel>
                                                        Confirm Password
                                                    </FieldLabel>
                                                    <Input
                                                        type="password"
                                                        placeholder="Confirm Password"
                                                        aria-label="Confirm password"
                                                        value={
                                                            state.passwordConfirm
                                                        }
                                                        onChange={(event) =>
                                                            logic.setPasswordConfirm(
                                                                event.target
                                                                    .value,
                                                            )
                                                        }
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
                                                    />
                                                </Field>
                                                {passwordsDoNotMatch && (
                                                    <div className="">
                                                        <div>
                                                            Passwords must
                                                            match.
                                                        </div>
                                                    </div>
                                                )}
                                            </>
                                        )}
                                    </>
                                )}
                                <div className="">
                                    <Button
                                        type="submit"
                                        aria-label={
                                            isRecoveryMode
                                                ? 'Update password'
                                                : isCreateAdminMode
                                                  ? 'Create admin account'
                                                  : state.mode === 'signup'
                                                    ? 'Sign up with email'
                                                    : state.mode === 'login'
                                                      ? 'Log in with email'
                                                      : 'Send reset link'
                                        }
                                        disabled={
                                            isLoading ||
                                            (state.mode === 'forgot-password' &&
                                                !state.email) ||
                                            (shouldShowPasswordConfirmation &&
                                                (!state.passwordConfirm ||
                                                    !state.password ||
                                                    passwordsDoNotMatch))
                                        }
                                        loading={isLoading}
                                        variant="default"
                                        size="xl"
                                        className="w-full"
                                    >
                                        {isRecoveryMode
                                            ? 'Update password'
                                            : isCreateAdminMode
                                              ? 'Create admin account'
                                              : state.mode === 'signup'
                                                ? renderLoginSignupText(
                                                      'Sign up with email',
                                                  )
                                                : state.mode === 'login'
                                                  ? renderLoginSignupText(
                                                        'Log in with email',
                                                    )
                                                  : 'Send reset link'}
                                    </Button>
                                </div>
                            </form>
                        )}

                        {!isSignupOnlyMode &&
                            !isCreateAdminMode &&
                            isEmailFormVisible && (
                                <div className="">
                                    <Button
                                        aria-label={
                                            state.mode === 'forgot-password' ||
                                            isRecoveryMode
                                                ? 'Back to Login'
                                                : state.mode === 'signup'
                                                  ? 'Already have an account? Log in'
                                                  : "Don't have an account? Sign up"
                                        }
                                        onClick={
                                            state.mode === 'forgot-password' ||
                                            isRecoveryMode
                                                ? () => logic.setMode('login')
                                                : logic.toggleMode
                                        }
                                        disabled={isLoading}
                                        variant="ghost"
                                        size="sm"
                                        className="w-full"
                                    >
                                        {state.mode === 'forgot-password' ||
                                        isRecoveryMode
                                            ? renderLoginSignupText(
                                                  'Back to Login',
                                              )
                                            : state.mode === 'signup'
                                              ? renderLoginSignupText(
                                                    'Already have an account? Log in',
                                                )
                                              : renderLoginSignupText(
                                                    "Don't have an account? Sign up",
                                                )}
                                    </Button>
                                </div>
                            )}
                    </>
                )}
            </AuthPanel>
            {!props.embedded &&
                !props.framed &&
                (props.onHelpClick || props.themePreferenceControl) && (
                    <div className="fixed bottom-6 right-6 z-1000 flex items-center gap-2">
                        {props.themePreferenceControl}
                        {props.onHelpClick && (
                            <Button
                                aria-label="Help"
                                onClick={logic.handleHelpClick}
                                loading={state.helpState === 'running'}
                                disabled={state.helpState === 'running'}
                                variant="default"
                                size="lg"
                            >
                                <CircleHelpIcon className="shrink-0" />
                                {'Help'}
                            </Button>
                        )}
                    </div>
                )}
        </div>
    )
}

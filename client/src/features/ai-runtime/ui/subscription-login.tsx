import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import {
    EmptyContent,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
} from '@/features/core/ui/coss/empty'
import { Input } from '@/features/core/ui/coss/input'
import { Spinner } from '@/features/core/ui/coss/spinner'
import Icon from '@/features/core/ui/components/icon'
import type { IconKeys } from '@/features/icons/types'
import type React from 'react'
import type { AiRuntimeSubscriptionCeremony } from '../services/types'

export interface SubscriptionLoginProps {
    providerLabel: string
    /** Shown above the title when no spinner is. */
    providerIcon?: IconKeys
    ceremony?: AiRuntimeSubscriptionCeremony | null
    isWaiting: boolean
    authorizationCode: string
    codeSubmissionState: 'idle' | 'submitting' | 'submitted'
    error?: string | null
    titleId?: string
    /** False: the host shows the title and description itself (see `getSubscriptionLoginText`). */
    showText?: boolean
    onContinue: () => void
    onRetry: () => void
    onCodeChange: (code: string) => void
    onSubmitCode: () => void
}

export function getSubscriptionLoginText(
    props: Pick<
        SubscriptionLoginProps,
        'ceremony' | 'providerLabel' | 'isWaiting' | 'codeSubmissionState'
    >,
): { title: React.ReactNode; description: React.ReactNode } {
    const { title, description } = getSubscriptionLoginStep({
        ...props,
        authorizationCode: '',
        onCodeChange: () => {},
        onSubmitCode: () => {},
        onContinue: () => {},
    })
    return { title, description }
}

/** Renders `EmptyHeader` and `EmptyContent`; place it inside an `Empty`. */
export function SubscriptionLogin(props: SubscriptionLoginProps) {
    const { isLoading, title, description, action } =
        getSubscriptionLoginStep(props)
    const showText = props.showText ?? true
    const isClaudeCodeStep =
        props.ceremony?.provider === 'claude' &&
        Boolean(props.ceremony.verificationUrl)
    const showRetry =
        (props.isWaiting && !isClaudeCodeStep) || Boolean(props.error)

    return (
        <>
            {isLoading || showText ? (
                <EmptyHeader>
                    {isLoading ? (
                        <EmptyMedia>
                            <Spinner />
                        </EmptyMedia>
                    ) : props.providerIcon ? (
                        <EmptyMedia>
                            <Icon
                                icon={props.providerIcon}
                                size={40}
                                originalImage
                            />
                        </EmptyMedia>
                    ) : null}
                    {showText ? (
                        <EmptyTitle id={props.titleId}>{title}</EmptyTitle>
                    ) : null}
                    {showText && description ? (
                        <EmptyDescription>{description}</EmptyDescription>
                    ) : null}
                </EmptyHeader>
            ) : null}
            {action || props.error || showRetry ? (
                <EmptyContent className="mt-4">
                    {action}
                    {props.error ? (
                        <Alert variant="error" role="alert">
                            <AlertDescription>{props.error}</AlertDescription>
                        </Alert>
                    ) : null}
                    {showRetry ? (
                        <Button
                            variant="secondary"
                            size="sm"
                            onClick={props.onRetry}
                        >
                            Retry login
                        </Button>
                    ) : null}
                </EmptyContent>
            ) : null}
        </>
    )
}

function getSubscriptionLoginStep(
    props: Pick<
        SubscriptionLoginProps,
        | 'ceremony'
        | 'providerLabel'
        | 'isWaiting'
        | 'codeSubmissionState'
        | 'authorizationCode'
        | 'onCodeChange'
        | 'onSubmitCode'
        | 'onContinue'
    >,
) {
    const { ceremony, providerLabel, isWaiting, codeSubmissionState } = props
    const isClaude = ceremony?.provider === 'claude'

    let isLoading = false
    let title: React.ReactNode
    let description: React.ReactNode = null
    let action: React.ReactNode = null

    if (
        isClaude &&
        ceremony?.verificationUrl &&
        codeSubmissionState !== 'submitted'
    ) {
        title = <>Log in with {providerLabel}</>
        description = isWaiting
            ? 'Paste the code from Claude to finish.'
            : 'Get a login code from Claude, then paste it here.'
        action = (
            <div className="flex w-full flex-col gap-4 text-start">
                <div className="flex flex-col gap-2">
                    <span className="font-medium text-sm">Step 1</span>
                    <Button
                        size="lg"
                        className="w-full"
                        variant={isWaiting ? 'outline' : 'default'}
                        onClick={props.onContinue}
                    >
                        {isWaiting ? 'Get a new login code' : 'Get login code'}
                    </Button>
                </div>
                <div className="flex flex-col gap-2">
                    <span className="font-medium text-sm">Step 2</span>
                    <Input
                        size="lg"
                        aria-label={'Claude authorization code'}
                        placeholder="Paste code"
                        value={props.authorizationCode}
                        onChange={(event) =>
                            props.onCodeChange(event.target.value)
                        }
                        onKeyDown={(event) => {
                            event.stopPropagation()
                            if (
                                !event.defaultPrevented &&
                                !event.nativeEvent.isComposing &&
                                event.key === 'Enter'
                            )
                                props.onSubmitCode()
                        }}
                        disabled={codeSubmissionState === 'submitting'}
                    />
                    {props.authorizationCode.trim() ? (
                        <Button
                            size="lg"
                            className="w-full"
                            loading={codeSubmissionState === 'submitting'}
                            onClick={props.onSubmitCode}
                        >
                            Connect subscription
                        </Button>
                    ) : null}
                </div>
            </div>
        )
    } else if (isWaiting) {
        isLoading = true
        title = <>Waiting for Login with {providerLabel}</>
    } else if (ceremony?.verificationUrl && !ceremony.userCode) {
        title = <>Log in with {providerLabel}</>
        description = `Sign in to ${providerLabel} to connect.`
        action = (
            <Button size="lg" className="w-full" onClick={props.onContinue}>
                {`Continue with ${providerLabel}`}
            </Button>
        )
    } else if (ceremony?.userCode) {
        title = 'Your temporary login code'
        description = <>Copy it, then log in with {providerLabel}.</>
        action = (
            <>
                <Input
                    size="lg"
                    readOnly
                    aria-label={`${providerLabel} temporary login code`}
                    value={ceremony.userCode}
                />
                <Button
                    size="lg"
                    className="w-full"
                    disabled={!ceremony.verificationUrl}
                    onClick={props.onContinue}
                >
                    Copy and continue
                </Button>
            </>
        )
    } else {
        isLoading = true
        title = <>Preparing connection with {providerLabel}</>
        description = 'Preparing subscription sign-in…'
    }

    return { isLoading, title, description, action }
}

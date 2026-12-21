import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import {
    Card,
    CardDescription,
    CardFooter,
    CardHeader,
    CardPanel,
    CardTitle,
} from '@/features/core/ui/coss/card'
import {
    type AppIcon,
    ArrowRightIcon,
    BookOpenIcon,
    GlobeIcon,
    MonitorIcon,
} from '@/features/icons'
import Icon from '@/features/icons/icon'
import type { IconKeys } from '@/features/icons/types'

import type { FC } from 'react'

import { useLogic } from '@/features/core/logic/use-logic'

import type { OptionsContextType } from '@/options-script/types'
import { ResolvedImage } from '@/features/image-support/ui/resolved-image'
import type {
    OAuthAuthorizationRequest,
    OAuthRelayServiceInterface,
} from '../services/oauth-relay-service'
import { OAuthConnectorConsentLogic } from './oauth-connector-consent-logic'
import {
    getOAuthAuthorizeRouteState,
    isAllowedConnectorRedirect,
    parseUrl,
    resolveOAuthAuthorizationClientUrl,
    resolveOAuthAuthorizationCompleteUrl,
    resolveOAuthAuthorizationDenyUrl,
    type OAuthAuthorizeConfig,
} from './oauth-authorize-route-logic'

export type { OAuthAuthorizationRequest } from '../services/oauth-relay-service'
export type {
    OAuthAuthorizeConfig,
    OAuthAuthorizeRouteState,
} from './oauth-authorize-route-logic'
export {
    getOAuthAuthorizeRouteState,
    resolveOAuthAuthorizationClientUrl,
    resolveOAuthAuthorizationCompleteUrl,
    resolveOAuthAuthorizationDenyUrl,
}

function getRequestedScopes(scope: string | undefined): string[] {
    const requestedScopes =
        scope
            ?.split(/\s+/)
            .map((value) => value.trim())
            .filter(Boolean) ?? []

    return requestedScopes.length > 0
        ? Array.from(new Set(requestedScopes))
        : ['api:read', 'api:write']
}

type ConnectorCapability = {
    id: string
    icon: AppIcon
    label: string
}

function getScopeDescriptions(
    scope: string | undefined,
): ConnectorCapability[] {
    const requestedScopes = getRequestedScopes(scope)
    const descriptions: ConnectorCapability[] = []

    if (requestedScopes.includes('api:read')) {
        descriptions.push({
            id: 'read',
            icon: BookOpenIcon,
            label: 'Fetch everything you saved',
        })
    }
    if (requestedScopes.includes('api:write')) {
        descriptions.push({
            id: 'write',
            icon: GlobeIcon,
            label: 'Index new URLs',
        })
    }
    descriptions.push({
        id: 'dashboard',
        icon: MonitorIcon,
        label: 'Use the dashboard interface',
    })

    return descriptions
}

export type ConnectorProviderIcon = {
    icon: IconKeys
    originalImage: boolean
}

const CONNECTOR_PROVIDER_ICON_RULES: Array<{
    patterns: RegExp[]
    icon: IconKeys
    originalImage: boolean
}> = [
    {
        patterns: [/\bclaude\b/i, /\banthropic\b/i],
        icon: 'claude',
        originalImage: true,
    },
    {
        patterns: [/\bchatgpt\b/i, /\bopenai\b/i, /\bcodex\b/i],
        icon: 'appChatgpt',
        originalImage: false,
    },
    {
        patterns: [/\bgrok\b/i, /\bxai\b/i, /(?:^|[./])x\.ai(?:$|[/?])/i],
        icon: 'grok',
        originalImage: false,
    },
    {
        patterns: [/\bopenclaw\b/i],
        icon: 'openclaw',
        originalImage: false,
    },
    {
        patterns: [/\bhermes\b/i],
        icon: 'hermesagent',
        originalImage: false,
    },
    {
        patterns: [/\bperplexity\b/i],
        icon: 'aiProviderPerplexity',
        originalImage: true,
    },
    {
        patterns: [/\bgemini\b/i, /\bgoogle\b/i],
        icon: 'aiProviderGoogle',
        originalImage: true,
    },
    {
        patterns: [/\bmistral\b/i, /\ble\s*chat\b/i],
        icon: 'aiProviderMistralai',
        originalImage: true,
    },
    {
        patterns: [/\bdeepseek\b/i],
        icon: 'aiProviderDeepseek',
        originalImage: true,
    },
    {
        patterns: [/\bobsidian\b/i],
        icon: 'obsidianLogo',
        originalImage: true,
    },
    {
        patterns: [/\bnotion\b/i],
        icon: 'notion',
        originalImage: false,
    },
    {
        patterns: [/\bslack\b/i],
        icon: 'slack',
        originalImage: false,
    },
    {
        patterns: [/\btelegram\b/i],
        icon: 'telegram',
        originalImage: true,
    },
    {
        patterns: [/\bopenrouter\b/i],
        icon: 'openrouter',
        originalImage: false,
    },
]

export function resolveConnectorProviderIcon(
    clientName: string | null | undefined,
    redirectUri?: string | null,
): ConnectorProviderIcon {
    const candidates: string[] = []
    if (clientName?.trim()) {
        candidates.push(clientName.trim())
    }
    if (redirectUri?.trim()) {
        const parsed = parseUrl(redirectUri.trim())
        candidates.push(parsed ? parsed.hostname : redirectUri.trim())
    }

    for (const candidate of candidates) {
        for (const rule of CONNECTOR_PROVIDER_ICON_RULES) {
            if (rule.patterns.some((pattern) => pattern.test(candidate))) {
                return {
                    icon: rule.icon,
                    originalImage: rule.originalImage,
                }
            }
        }
    }

    return {
        icon: 'mcp',
        originalImage: false,
    }
}

export const OAuthConnectorConsent: FC<{
    context: OptionsContextType
    config: OAuthAuthorizeConfig
    oauthRelayService: OAuthRelayServiceInterface
}> = ({ context, config, oauthRelayService }) => {
    const websiteInputs1: ConstructorParameters<
        typeof OAuthConnectorConsentLogic
    >[0]['initialInputs'] = {
        oauthRelay: oauthRelayService,
        endpoint: resolveOAuthAuthorizationCompleteUrl(
            config.authorizationRequest.resource,
        ),
        clientLookupEndpoint: resolveOAuthAuthorizationClientUrl(
            config.authorizationRequest.resource,
        ),
        authorizationRequest: config.authorizationRequest,
        accessDeniedRedirectUrl: resolveOAuthAuthorizationDenyUrl(
            config.authorizationRequest,
        ),
        assignLocation: (url) => {
            if (!isAllowedConnectorRedirect(url)) {
                throw new Error('Unsupported connector redirect URI.')
            }
            window.location.assign(url)
        },
    }
    const { logic, state } = useLogic({
        LogicClass: OAuthConnectorConsentLogic,
        deps: {
            auth: context.bgModules.auth,
            errorHandling: context.bgModules.errorHandling,
        },
        inputs: websiteInputs1,
    })
    const {
        verifyClientState,
        verifyClientError,
        verifiedClientName,
        authorizeState,
        authorizeError,
    } = state
    const isVerifyingClient =
        verifyClientState === 'pristine' || verifyClientState === 'running'
    const isClientInvalid = verifyClientState === 'error'
    const isSubmitting =
        authorizeState === 'running' || authorizeState === 'success'
    const displayClientName = verifiedClientName ?? 'this connector'
    const status = isClientInvalid
        ? {
              type: 'error',
              headline: 'Invalid connector request.',
              detail:
                  verifyClientError ??
                  'This connector request is invalid or no longer registered.',
          }
        : authorizeState === 'error'
          ? {
                type: 'error',
                headline: 'Authorization failed.',
                detail: authorizeError ?? 'Try again.',
            }
          : isSubmitting
            ? {
                  type: 'submitting',
                  headline: 'Finalizing connector.',
                  detail: 'Memex is issuing an authorization code for the connector.',
              }
            : isVerifyingClient
              ? {
                    type: 'verifying',
                    headline: 'Verifying connector.',
                    detail: 'Checking the connector registration with Memex.',
                }
              : {
                    type: 'idle',
                    headline: 'Memex account connected.',
                    detail: 'Review the requested access, then approve the connector.',
                }
    const requestedCapabilities = getScopeDescriptions(
        config.authorizationRequest.scope,
    )
    const providerIcon = resolveConnectorProviderIcon(
        verifiedClientName,
        config.authorizationRequest.redirect_uri,
    )

    return (
        <main className="flex min-h-screen w-full items-center justify-center bg-background p-4">
            <Card
                render={<section />}
                className="w-full max-w-xs animate-in fade-in zoom-in-98 slide-in-from-bottom-3 duration-300 ease-out fill-mode-both motion-reduce:animate-none"
            >
                <CardHeader className="justify-items-center text-center">
                    <div className="mb-2.5 flex items-center justify-center gap-4 pt-4">
                        <Icon
                            icon={providerIcon.icon}
                            originalImage={providerIcon.originalImage}
                            size={40}
                            className="text-foreground"
                        />
                        <ArrowRightIcon
                            aria-hidden="true"
                            className="size-4 shrink-0 text-muted-foreground"
                        />
                        <ResolvedImage
                            src={context.services.icons.getIconURL('memexLogo')}
                            className="size-10 object-contain"
                        />
                    </div>
                    <div className="flex flex-col items-center gap-2">
                        <h1 className="text-xl font-bold leading-none">
                            Connect {displayClientName}
                        </h1>
                        <CardDescription>
                            {displayClientName} needs your permission
                            <br />
                            to access your Memex account.
                        </CardDescription>
                    </div>
                </CardHeader>
                <CardPanel>
                    <div className="flex flex-col gap-4">
                        <ul
                            aria-label="Connector permissions"
                            className="m-0 flex list-none flex-col gap-3 px-0 py-4"
                        >
                            {requestedCapabilities.map(
                                ({ id, icon: CapabilityIcon, label }) => (
                                    <li
                                        key={id}
                                        className="flex items-center gap-3 text-sm text-foreground"
                                    >
                                        <span
                                            aria-hidden="true"
                                            className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"
                                        >
                                            <CapabilityIcon className="size-4" />
                                        </span>
                                        <span>{label}</span>
                                    </li>
                                ),
                            )}
                        </ul>
                        {status.type === 'error' && (
                            <Alert role="alert" variant="error">
                                <AlertDescription>
                                    {status.detail}
                                </AlertDescription>
                            </Alert>
                        )}
                        {(status.type === 'submitting' ||
                            status.type === 'verifying') && (
                            <Alert variant="info">
                                <AlertDescription>
                                    {status.detail}
                                </AlertDescription>
                            </Alert>
                        )}
                    </div>
                </CardPanel>
                <CardFooter>
                    <div className="flex w-full flex-col items-center gap-2">
                        <Button
                            type="button"
                            onClick={logic.authorize}
                            disabled={
                                isSubmitting ||
                                isVerifyingClient ||
                                isClientInvalid
                            }
                            loading={isSubmitting}
                            aria-label="Authorize connector"
                            variant="default"
                            size="default"
                            className="w-full"
                        >
                            {'Authorize connector'}
                        </Button>
                        <Button
                            type="button"
                            onClick={logic.cancel}
                            disabled={isSubmitting || isClientInvalid}
                            variant="secondary"
                            size="default"
                            className="w-full"
                        >
                            {'Cancel'}
                        </Button>
                    </div>
                </CardFooter>
            </Card>
        </main>
    )
}

export const OAuthConnectorRequestError: FC<{ message: string }> = ({
    message,
}) => (
    <main className="flex min-h-screen w-full items-center justify-center bg-background p-4">
        <Card
            render={<section />}
            className="w-full max-w-xs animate-in fade-in zoom-in-98 slide-in-from-bottom-3 duration-300 ease-out fill-mode-both motion-reduce:animate-none"
        >
            <CardHeader className="text-center">
                <CardTitle render={<h1 />}>Invalid connector request</CardTitle>
                <CardDescription>
                    This approval link is missing required OAuth details.
                </CardDescription>
            </CardHeader>
            <CardPanel>
                <Alert role="alert" variant="error">
                    <AlertDescription>{message}</AlertDescription>
                </Alert>
            </CardPanel>
        </Card>
    </main>
)

import type { IconKeys } from '@/features/icons/types'
import type { OAuthProviderId } from '@app/common/features/auth/services/types'

export type AuthPageOAuthProvider = Extract<
    OAuthProviderId,
    'apple' | 'google' | 'twitter' | 'github' | 'chatgpt' | 'claude' | 'grok'
>
export const DEFAULT_OAUTH_PROVIDERS: AuthPageOAuthProvider[] = [
    'google',
    'twitter',
]
export const OAUTH_PROVIDER_CONFIG: Record<
    AuthPageOAuthProvider,
    {
        label: string
        signupLabel: string
        icon: IconKeys
    }
> = {
    chatgpt: {
        label: 'Continue with ChatGPT',
        signupLabel: 'Continue with ChatGPT',
        icon: 'openAIicon',
    },
    claude: {
        label: 'Continue with Claude',
        signupLabel: 'Continue with Claude',
        icon: 'claude',
    },
    grok: {
        label: 'Continue with Grok',
        signupLabel: 'Continue with Grok',
        icon: 'grok',
    },
    apple: {
        label: 'Continue with Apple',
        signupLabel: 'Sign up with Apple',
        icon: 'apple',
    },
    google: {
        label: 'Continue with Google',
        signupLabel: 'Sign up with Google',
        icon: 'googleLogo',
    },
    twitter: {
        label: 'Login with X',
        signupLabel: 'Sign up with X',
        icon: 'xLogo',
    },
    github: {
        label: 'Continue with GitHub',
        signupLabel: 'Sign up with GitHub',
        icon: 'githubLogo',
    },
}

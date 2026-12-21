import type { AgentPluginSetupProps } from '@/features/external-agent-handoff/ui/agent-plugin-setup'
import type { IconSource } from '@/features/icons/types'
import {
    ANDROID_PLAY_STORE_URL,
    CHROME_WEBSTORE_DOWNLOAD_URL,
    IOS_APP_STORE_URL,
} from '@/features/onboarding/download-target'
import { memexGithubUrl } from '@app/common/features/memex-services/github'

const OBSIDIAN_PLUGIN_DOWNLOAD_URL = memexGithubUrl(
    'memex-obsidian',
    '/raw/main/memex-obsidian.zip',
)
const GENSPARK_MCP_DOCS_URL =
    'https://docs.memex.garden/for-agents/genspark-mcp'
const GBRAIN_MCP_DOCS_URL = 'https://docs.memex.garden/for-agents/gbrain-mcp'
const GPTR_MCP_DOCS_URL = 'https://docs.memex.garden/for-agents/gptr-mcp'

export type DownloadLink = {
    label: string
    ariaLabel: string
    title: string
    href?: string
    icon: IconSource
    originalImage?: boolean
    target?: string
    rel?: string
    agentPluginId?: NonNullable<AgentPluginSetupProps['initialAgentPlugin']>
}

export const DOWNLOAD_LINKS: DownloadLink[] = [
    {
        label: 'Chrome',
        ariaLabel: 'Install Memex extension from Chrome Web Store',
        title: 'Install Chrome extension',
        href: CHROME_WEBSTORE_DOWNLOAD_URL,
        icon: 'chromeMonochrome',
    },
    {
        label: 'iOS',
        ariaLabel: 'Download Memex app from iOS App Store',
        title: 'Download for iOS',
        href: IOS_APP_STORE_URL,
        icon: 'apple',
        originalImage: true,
    },
    {
        label: 'Android',
        ariaLabel: 'Download Memex app from Google Play',
        title: 'Download for Android',
        href: ANDROID_PLAY_STORE_URL,
        icon: 'playStoreMonochrome',
    },
    {
        label: 'Obsidian',
        ariaLabel: 'Download Memex Obsidian plugin from GitHub',
        title: 'Download Obsidian plugin',
        href: OBSIDIAN_PLUGIN_DOWNLOAD_URL,
        icon: 'obsidianMonochrome',
    },
    {
        label: 'GenSpark',
        ariaLabel: 'Open GenSpark MCP setup instructions',
        title: 'Set up GenSpark MCP',
        href: GENSPARK_MCP_DOCS_URL,
        icon: 'genspark',
        originalImage: true,
    },
    {
        label: 'GBrain',
        ariaLabel: 'Open GBrain MCP setup instructions',
        title: 'Set up GBrain MCP',
        href: GBRAIN_MCP_DOCS_URL,
        icon: 'gbrain',
        originalImage: true,
    },
    {
        label: 'GPTR',
        ariaLabel: 'Open GPT Researcher MCP setup instructions',
        title: 'Set up GPT Researcher MCP',
        href: GPTR_MCP_DOCS_URL,
        icon: 'gptr',
        originalImage: true,
    },
    {
        label: 'Codex',
        ariaLabel: 'Connect Memex to Codex',
        title: 'Connect Codex',
        icon: 'openAIicon',
        agentPluginId: 'chatgpt',
    },
    {
        label: 'Claude',
        ariaLabel: 'Connect Memex to Claude',
        title: 'Connect Claude',
        icon: 'claude',
        agentPluginId: 'claude',
    },
    {
        label: 'Grok',
        ariaLabel: 'Connect Memex to Grok',
        title: 'Connect Grok',
        icon: 'aiProviderXAi',
        agentPluginId: 'grok',
    },
]

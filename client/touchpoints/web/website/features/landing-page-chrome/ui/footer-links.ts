import { API_DOCS_URL } from '@/features/help/docs-url'
import {
    ANDROID_PLAY_STORE_URL,
    CHROME_WEBSTORE_DOWNLOAD_URL,
    IOS_APP_STORE_URL,
} from '@/features/onboarding/download-target'

export interface FooterLinkConfig {
    label: string
    href: string
    target?: string
    rel?: string
}

const getDocsUrl = (path: string) =>
    new URL(path.replace(/^\//, ''), API_DOCS_URL).toString()

export const FOOTER_COMPARISON_LINKS = [
    { label: 'Readwise', href: '/compare/readwise-reader', active: true },
    { label: 'Raindrop', href: '/compare/raindrop', active: false },
    { label: 'NotebookLM', href: '/compare/notebooklm', active: false },
    { label: 'Recall', href: '/compare/recall', active: false },
    { label: 'Glasp', href: '/compare/glasp', active: false },
    { label: 'remio', href: '/compare/remio', active: false },
] as const

export const FOOTER_DOWNLOAD_LINKS: ReadonlyArray<FooterLinkConfig> = [
    {
        label: 'Chrome',
        href: CHROME_WEBSTORE_DOWNLOAD_URL,
        target: '_blank',
        rel: 'noopener noreferrer',
    },
    {
        label: 'iOS',
        href: IOS_APP_STORE_URL,
        target: '_blank',
        rel: 'noopener noreferrer',
    },
    {
        label: 'Android',
        href: ANDROID_PLAY_STORE_URL,
        target: '_blank',
        rel: 'noopener noreferrer',
    },
    {
        label: 'Obsidian',
        href: getDocsUrl('/for-agents/obsidian-plugin'),
        target: '_blank',
        rel: 'noopener noreferrer',
    },
    {
        label: 'Claude',
        href: getDocsUrl('/for-agents/claude-plugin'),
        target: '_blank',
        rel: 'noopener noreferrer',
    },
    {
        label: 'Codex',
        href: getDocsUrl('/for-agents/codex-plugin'),
        target: '_blank',
        rel: 'noopener noreferrer',
    },
]

export const FOOTER_FREE_TOOL_LINKS = [
    {
        label: 'YouTube Transcript Generator',
        href: '/tools/youtube-transcriber/',
        active: true,
    },
    {
        label: 'YouTube Video Summarizer',
        href: '/tools/youtube-summarizer/',
        active: true,
    },
    {
        label: 'YouTube Note Taker',
        href: '/tools/youtube-note-taker/',
        active: true,
    },
    {
        label: 'YouTube RSS Feed Generator',
        href: '/tools/youtube-rss-feed-generator/',
        active: true,
    },
    {
        label: 'PDF Annotator',
        href: '/tools/pdf-annotate-export/',
        active: true,
    },
    {
        label: 'Website Annotator',
        href: '/tools/website-annotate-export/',
        active: true,
    },
    {
        label: 'YouTube Translator',
        href: '/tools/youtube-translator',
        active: false,
    },
    {
        label: 'AI PDF Summarizer',
        href: '/tools/pdf-summarizer',
        active: false,
    },
] as const

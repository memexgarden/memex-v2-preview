import {
    memexGithubRepo,
    memexGithubUrl,
} from '@app/common/features/memex-services/github'

export const GROK_BUILD_INSTALL_URL = 'https://docs.x.ai/build/overview'

export const MEMEX_GROK_PLUGIN_INSTALL_URL = memexGithubUrl(
    'memex-grok',
    '#install',
)

export const MEMEX_GROK_PLUGIN_INSTALL_PROMPT = `Install and configure Memex for Grok Build. Run \`grok plugin install ${memexGithubRepo('memex-grok')} --trust\`, then run \`grok plugin enable memex-grok\`. Start a new Grok session, open /mcps, authenticate the bundled Memex MCP connection with OAuth, and verify it by using discover_actions. Use the Memex actions for library search, saving/indexing public URLs, exact-URL retrieval, transcripts, HTML, and PDF data. Do not configure raw Memex API keys or a separate REST integration.`

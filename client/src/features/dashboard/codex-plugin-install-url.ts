import { memexGithubUrl } from '@app/common/features/memex-services/github'

export const MEMEX_CODEX_PLUGIN_DOWNLOAD_URL = memexGithubUrl(
    'memex-codex',
    '/raw/main/memex-codex.zip',
)

export const MEMEX_CODEX_PLUGIN_INSTALL_PROMPT = `Install the Memex plugin for Codex using this plugin download URL: ${MEMEX_CODEX_PLUGIN_DOWNLOAD_URL}. Then connect Memex with OAuth. When registering the OAuth client, identify it as client_name "Memex Codex plugin" and, if supported, include memex_client_source "memex_codex_plugin". Do not search the web for the plugin; use the URL above.`

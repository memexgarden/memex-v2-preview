import { memexGithubUrl } from "@app/common/features/core/utils/instance/memex-github";

const MEMEX_CHATGPT_PLUGIN_DOWNLOAD_URL = memexGithubUrl(
  "memex-chatgpt",
  "/raw/main/memex-chatgpt.zip",
);

export const MEMEX_CHATGPT_PLUGIN_INSTALL_PROMPT = `Install the Memex ChatGPT plugin using this plugin download URL: ${MEMEX_CHATGPT_PLUGIN_DOWNLOAD_URL}. Then connect Memex with OAuth. When registering the OAuth client, identify it as client_name "Memex ChatGPT plugin" and, if supported, include memex_client_source "memex_codex_plugin". Do not search the web for the plugin; use the URL above.`;

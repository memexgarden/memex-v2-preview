import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
    ProviderLaunchContext,
    ProviderProcessAdapter,
    ProviderProtocolSession,
} from './provider-runtime-adapter'
import type { AiRuntimeCapabilitySnapshot } from '../types'
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from '../common-runtime-values'
import { OPENROUTER_API_BASE_URL } from '../auth/api-key-credential'
import { CodexSessionStateStorage } from '../storage/codex-session-state'
import { CodexProtocolSession } from './codex-app-server-adapter'

const capabilities: AiRuntimeCapabilitySnapshot = {
    version: 1,
    provider: 'openrouter',
    runtimeVersion: '0.178.0',
    adapterVersion: '0.0.1',
    capturedAt: new Date().toISOString(),
    supportedAuthModes: ['api_key'],
    sessionStateMode: 'encrypted_bundle',
    supportsSessionResume: true,
    supportsSteering: true,
    cancellationMode: 'cooperative',
    approvalMode: 'native_resume',
    supportsMcp: true,
    supportsRemoteMcp: true,
    supportsLocalMcp: true,
    supportsNativeWeb: true,
    supportsShell: false,
    supportsFilesystem: false,
    supportsStructuredOutput: true,
}

// Codex reads model providers only from the user-level config in CODEX_HOME.
// The key stays in the process environment: the auth command prints it, so it
// never reaches this file, argv, or the captured session checkpoint.
const OPENROUTER_CODEX_CONFIG = `model_provider = "openrouter"

[model_providers.openrouter]
name = "OpenRouter"
base_url = "${OPENROUTER_API_BASE_URL}"
wire_api = "responses"

[model_providers.openrouter.auth]
command = "sh"
args = ["-c", "printf %s \\"$OPENROUTER_API_KEY\\""]
`

/** Runs Codex app-server against OpenRouter's stateless Responses API with the user's key. */
export class OpenRouterCodexAdapter implements ProviderProcessAdapter {
    readonly provider = 'openrouter' as const
    readonly capabilities = capabilities
    private readonly state = new CodexSessionStateStorage()

    constructor(private readonly command: string) {}

    createSession(context: ProviderLaunchContext): ProviderProtocolSession {
        if (context.connection.authMode !== 'api_key') {
            throw new Error('OpenRouter connections require an API key')
        }
        const model = context.execution.request.metadata?.model
        if (
            typeof model !== 'string' ||
            !model.trim() ||
            model === AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID
        ) {
            throw new Error('Choose an OpenRouter model before running a task')
        }
        if (context.session.nativeSessionId) {
            this.state.rebaseRolloutPaths(context.nativeHome)
        }
        // A home saved while the shell was on may hold planted exec
        // environments. config.toml is overwritten below.
        rmSync(join(context.nativeHome, 'environments.toml'), { force: true })
        writeFileSync(
            join(context.nativeHome, 'config.toml'),
            OPENROUTER_CODEX_CONFIG,
            { mode: 0o600 },
        )
        const session = new CodexProtocolSession(context)
        session.launchSpec.command = this.command
        session.launchSpec.secretEnv = {
            OPENROUTER_API_KEY: context.credential,
        }
        return session
    }
}

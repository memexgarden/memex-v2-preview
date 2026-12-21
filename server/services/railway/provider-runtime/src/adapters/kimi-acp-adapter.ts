import type { AiRuntimeCapabilitySnapshot } from '../types'
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from '../common-runtime-values'
import { parseCompatibleApiKeyCredential } from '../auth/api-key-credential'
import { AcpProviderAdapter } from './acp-provider-adapter'

const KIMI_DEFAULT_API_MODEL = 'kimi-k3'

const capabilities: AiRuntimeCapabilitySnapshot = {
    version: 1,
    provider: 'kimi',
    runtimeVersion: '0.31.1',
    adapterVersion: '0.0.1',
    capturedAt: new Date().toISOString(),
    supportedAuthModes: ['subscription', 'api_key'],
    sessionStateMode: 'encrypted_bundle',
    supportsSessionResume: true,
    supportsSteering: false,
    cancellationMode: 'cooperative',
    approvalMode: 'live_process',
    supportsMcp: true,
    supportsRemoteMcp: true,
    supportsLocalMcp: true,
    supportsNativeWeb: true,
    supportsShell: true,
    supportsFilesystem: true,
    supportsStructuredOutput: false,
}

export class KimiAcpAdapter extends AcpProviderAdapter {
    constructor(command: string) {
        super({
            provider: 'kimi',
            displayName: 'Kimi',
            command,
            capabilities,
            configureLaunch: (context) => {
                const requestedModel = context.execution.request.metadata?.model
                const model =
                    typeof requestedModel === 'string' &&
                    requestedModel !== AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID
                        ? requestedModel
                        : undefined
                const env: Record<string, string> = {
                    KIMI_CODE_HOME: context.nativeHome,
                    KIMI_DISABLE_TELEMETRY: '1',
                    KIMI_CODE_NO_AUTO_UPDATE: '1',
                }
                if (context.connection.authMode === 'subscription') {
                    return {
                        args: model ? ['--model', model, 'acp'] : ['acp'],
                        env,
                    }
                }

                const credential = parseCompatibleApiKeyCredential(
                    'kimi',
                    context.credential,
                )
                const apiModel = model ?? KIMI_DEFAULT_API_MODEL
                return {
                    args: ['acp'],
                    env: {
                        ...env,
                        KIMI_MODEL_NAME: apiModel,
                        KIMI_MODEL_DISPLAY_NAME: apiModel,
                        KIMI_MODEL_PROVIDER_TYPE: 'kimi',
                        KIMI_MODEL_BASE_URL: credential.baseUrl,
                    },
                    secretEnv: { KIMI_MODEL_API_KEY: credential.apiKey },
                }
            },
        })
    }
}

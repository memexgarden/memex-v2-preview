import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AiRuntimeCapabilitySnapshot } from '../types'
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from '../common-runtime-values'
import { parseCompatibleApiKeyCredential } from '../auth/api-key-credential'
import { AcpProviderAdapter } from './acp-provider-adapter'
import {
    getRecord,
    isProviderWebSearchEnabled,
} from './provider-runtime-adapter'

const QWEN_DEFAULT_API_MODEL = 'qwen3.7-plus'

const capabilities: AiRuntimeCapabilitySnapshot = {
    version: 1,
    provider: 'qwen',
    runtimeVersion: '0.21.4',
    adapterVersion: '0.0.1',
    capturedAt: new Date().toISOString(),
    supportedAuthModes: ['api_key'],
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

export class QwenAcpAdapter extends AcpProviderAdapter {
    constructor(command: string) {
        super({
            provider: 'qwen',
            displayName: 'Qwen',
            command,
            capabilities,
            configureLaunch: (context) => {
                const credential = parseCompatibleApiKeyCredential(
                    'qwen',
                    context.credential,
                )
                const requestedModel = context.execution.request.metadata?.model
                const model =
                    typeof requestedModel === 'string' &&
                    requestedModel !== AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID
                        ? requestedModel
                        : QWEN_DEFAULT_API_MODEL
                if (
                    context.execution.request.metadata?.thinkingLevel === 'none'
                ) {
                    // Keep this setting in the execution workspace, not the
                    // account's persisted native home shared with other tasks.
                    const settingsDirectory = join(context.workspace, '.qwen')
                    const settingsPath = join(
                        settingsDirectory,
                        'settings.json',
                    )
                    const settings = getRecord(
                        existsSync(settingsPath)
                            ? JSON.parse(readFileSync(settingsPath, 'utf8'))
                            : {},
                    )
                    const modelSettings = getRecord(settings.model)
                    const generationConfig = getRecord(
                        modelSettings.generationConfig,
                    )
                    const modelProviders = getRecord(settings.modelProviders)
                    const openaiModels = Array.isArray(modelProviders.openai)
                        ? modelProviders.openai.map(getRecord)
                        : []
                    const selectedModel = openaiModels.find(
                        (entry) => entry.id === model,
                    )
                    const noThinkingConfig = {
                        ...generationConfig,
                        ...getRecord(selectedModel?.generationConfig),
                        reasoning: false,
                        extra_body: {
                            ...getRecord(generationConfig.extra_body),
                            ...getRecord(
                                getRecord(selectedModel?.generationConfig)
                                    .extra_body,
                            ),
                            enable_thinking: false,
                        },
                    }
                    mkdirSync(settingsDirectory, { recursive: true })
                    writeFileSync(
                        settingsPath,
                        JSON.stringify({
                            ...settings,
                            model: {
                                ...modelSettings,
                                generationConfig: noThinkingConfig,
                            },
                            // Per-model configuration takes precedence over
                            // global generationConfig in the Qwen CLI.
                            modelProviders: {
                                ...modelProviders,
                                openai: [
                                    ...openaiModels.filter(
                                        (entry) => entry.id !== model,
                                    ),
                                    {
                                        ...selectedModel,
                                        id: model,
                                        baseUrl: credential.baseUrl,
                                        envKey: 'OPENAI_API_KEY',
                                        generationConfig: noThinkingConfig,
                                    },
                                ],
                            },
                        }),
                        { mode: 0o600 },
                    )
                }
                return {
                    args: [
                        '--acp',
                        '--auth-type',
                        'openai',
                        '--model',
                        model,
                        ...(isProviderWebSearchEnabled(context)
                            ? []
                            : ['--exclude-tools', 'web_fetch,web_search']),
                    ],
                    env: {
                        QWEN_HOME: context.nativeHome,
                        QWEN_RUNTIME_DIR: context.nativeHome,
                        QWEN_TELEMETRY_ENABLED: '0',
                        OPENAI_BASE_URL: credential.baseUrl,
                        OPENAI_MODEL: model,
                        QWEN_MODEL: model,
                    },
                    secretEnv: { OPENAI_API_KEY: credential.apiKey },
                }
            },
        })
    }
}

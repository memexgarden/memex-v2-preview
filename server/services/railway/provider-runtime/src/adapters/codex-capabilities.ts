import type { AiRuntimeCapabilitySnapshot } from '../types'

export const codexCapabilities: AiRuntimeCapabilitySnapshot = {
    version: 1,
    provider: 'codex',
    runtimeVersion: '0.178.0',
    adapterVersion: '0.0.1',
    capturedAt: new Date().toISOString(),
    supportedAuthModes: ['subscription', 'api_key'],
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

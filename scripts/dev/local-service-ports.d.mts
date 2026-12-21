export interface LocalServicePorts {
    web: number
    api: number
    db: number
    gateway: number
    backgroundWorkers: number
    mediaTranscription: number
    metro: number
    providerRuntime: number
    testService: number
    openHands: number
    appium: number
    iosExportBridge: number
}

export const DEFAULT_LOCAL_SERVICE_PORTS: Readonly<LocalServicePorts>
export const DEFAULT_UI_E2E_PORT_OFFSET: number
export function resolveLocalServicePorts(
    environment?: NodeJS.ProcessEnv,
): Readonly<LocalServicePorts>
export function localServiceUrls(environment?: NodeJS.ProcessEnv): Readonly<{
    webOrigin: string
    apiUrl: string
    databaseUrl: string
    gatewayUrl: string
    backgroundWorkersUrl: string
    mediaTranscriptionUrl: string
    providerRuntimeUrl: string
    testServiceUrl: string
    openHandsUrl: string
}>

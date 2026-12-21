export interface BlogServiceInterface {
    triggerDeployment(): Promise<
        | { configured: false }
        | { configured: true; ok: true }
        | { configured: true; ok: false; errorBody: string }
    >
}

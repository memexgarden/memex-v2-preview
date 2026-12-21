import type { WrapperOptions, WrapperDeps } from '@shared/wrapper.ts'

export type ResolveTwitterBotDashboardViewerInput = {
    tid?: string | null
}

export async function resolveTwitterBotDashboardViewerApi(
    payload: ResolveTwitterBotDashboardViewerInput,
    deps: WrapperDeps,
) {
    return deps.twitterBotWorkflow.resolveDashboardViewer({
        tid: payload.tid,
        userId: deps.userId,
    })
}

export const resolveTwitterBotDashboardViewerApiOptions: WrapperOptions = {
    requiresAuth: false,
    anonymousAccessAllowed: true,
}

import { Effect } from 'effect'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import type { DemoModeConfig } from '@app/common/features/demo-mode/types'
import { HERO_PREVIEW_SLUG } from '@/features/demo-mode/config'
import { DEMO_MODE_QUERY_PARAM } from '@app/common/features/demo-mode/types'

import { DEFAULT_UI_THEME_PREFERENCE } from '@/utils/ui-theme-bootstrap'

export type CardLayout = 'capture' | 'agents'
export function getCardPreview(search: string): CardLayout | null {
    const params = new URLSearchParams(search)
    if (params.get(DEMO_MODE_QUERY_PARAM) !== HERO_PREVIEW_SLUG) return null
    const layout = params.get('cards')
    return layout === 'capture' || layout === 'agents' ? layout : null
}

export function getPreviewMode(
    demoMode: DemoModeConfig | null,
    search: string,
) {
    const isPreview = demoMode?.slug === HERO_PREVIEW_SLUG
    const isDashboardPreview = isPreview && demoMode.surface === 'dashboard'
    const cards = getCardPreview(search)
    const theme = cards && new URLSearchParams(search).get('uiTheme')
    const preference =
        theme === 'dark' || theme === 'light'
            ? theme
            : DEFAULT_UI_THEME_PREFERENCE
    return {
        isPreview,
        previewPreference: isDashboardPreview ? preference : null,
        usePreviewLibrary:
            isDashboardPreview &&
            (import.meta.env.MODE === 'benchmark' || cards != null),
    } as const
}

export function loadDemoContextEffect(
    demoMode: DemoModeConfig,
    modules: BackgroundModuleRemoteInterfaces,
    usePreviewLibrary: boolean,
) {
    return Effect.gen(function* () {
        const { createDemoContext } = yield* Effect.tryPromise({
            try: () => import('@/features/app-runtime/create-demo-context'),
            catch: (error) => error,
        })
        const previewLibrary = usePreviewLibrary
            ? (yield* Effect.tryPromise({
                  try: () => import('./preview-pages'),
                  catch: (error) => error,
              })).createPreviewLibrary()
            : undefined
        return yield* Effect.tryPromise({
            try: () =>
                createDemoContext({
                    demoMode,
                    modules,
                    previewLibrary,
                }),
            catch: (error) => error,
        })
    })
}

export function loadDemoContext(
    demoMode: DemoModeConfig,
    modules: BackgroundModuleRemoteInterfaces,
    usePreviewLibrary: boolean,
) {
    return Effect.runPromise(
        loadDemoContextEffect(demoMode, modules, usePreviewLibrary),
    )
}

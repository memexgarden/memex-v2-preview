export const AUTH_PATH = '/auth'
export const CHECKOUT_PATH = '/checkout'
export const DASHBOARD_PATH = '/dashboard'

export const APP_ENTRY_ROUTE_PREFIX_PATHS = [
    '/admin',
    '/ask',
    DASHBOARD_PATH,
    '/note',
    '/read',
    '/summarize',
    '/transcribe',
    '/views',
] as const

export const APP_ENTRY_EXACT_PATHS = new Set([
    AUTH_PATH,
    '/auth/extension-pairing',
    CHECKOUT_PATH,
    DASHBOARD_PATH,
    '/embed/obsidian-sidebar',
    '/get-started',
    '/integrations',
    '/invite',
    '/landing-sidebar-demo',
    '/landing-youtube-demo',
    '/login',
    '/migrate',
    '/mobile-content-script-bridge',
    '/onboarding',
    '/search',
    '/components',
    '/theme',
    '/upgradeSuccessful',
])

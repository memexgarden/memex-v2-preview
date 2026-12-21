export const MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE =
    'MEMEX_MOBILE_BROWSER_OPEN_URL'

export interface MobileBrowserOpenUrlMessage {
    type: typeof MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE
    url: string
    savedUrl?: string
    selectorId?: string
    returnToDashboard?: boolean
}

export const MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE =
    'MEMEX_MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY'

export const MOBILE_SIDEBAR_DRAWER_ACTIONS = [
    'open',
    'savePage',
    'addTag',
    'askAi',
    'search',
    'showNotes',
    'menu',
] as const
export type MobileSidebarDrawerAction =
    (typeof MOBILE_SIDEBAR_DRAWER_ACTIONS)[number]

export const MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT =
    'memex-mobile-native-bridge-message'

export interface MobileRpcRequest {
    type: 'RPC_REQUEST'
    id: string
    moduleName: string
    methodName: string
    args: unknown[]
}

export interface MobileRpcResponse {
    type: 'RPC_RESPONSE'
    id: string
    result?: unknown
    error?:
        | string
        | {
              message: string
              errorCode?: string
          }
    stream?: boolean
    done?: boolean
}

/**
 * Messages that the in-page UI may send about a needed server update. They
 * only read whether an update is needed and open the extension's own server
 * settings page; the update itself starts only from that page.
 */
export const MEMEX_SERVER_UPDATE_NOTICE_MESSAGE =
    'MEMEX_SERVER_UPDATE_NOTICE' as const

export type MemexServerUpdateNoticeMessage =
    | { type: typeof MEMEX_SERVER_UPDATE_NOTICE_MESSAGE; action: 'status' }
    | {
          type: typeof MEMEX_SERVER_UPDATE_NOTICE_MESSAGE
          action: 'open-settings'
      }

export type MemexServerUpdateNoticeResponse =
    | {
          ok: true
          required?: boolean
          isAdmin?: boolean | null
          signedIn?: boolean | null
      }
    | { ok: false; error: string }

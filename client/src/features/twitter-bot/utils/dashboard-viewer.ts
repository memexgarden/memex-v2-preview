import type { ResolveTwitterBotDashboardViewerOutput } from '@app/common/features/twitter-bot/dashboard-viewer-types'

export type TwitterBotDashboardViewerState =
    | {
          status: 'inactive'
          requestedTid: null
          twitterHandle: null
          isReadOnly: false
      }
    | {
          status: 'loading'
          requestedTid: string
          twitterHandle: string | null
          isReadOnly: true
      }
    | ({
          requestedTid: string
      } & ResolveTwitterBotDashboardViewerOutput)
    | {
          status: 'error'
          requestedTid: string
          twitterHandle: string | null
          isReadOnly: true
          message?: string
      }

export function getInactiveTwitterBotDashboardViewerState(): TwitterBotDashboardViewerState {
    return {
        status: 'inactive',
        requestedTid: null,
        twitterHandle: null,
        isReadOnly: false,
    }
}

export function normalizeTwitterBotDashboardTid(search: string): string | null {
    const rawTid = new URLSearchParams(search).get('tid')
    if (!rawTid) {
        return null
    }

    const normalized = rawTid.trim().replace(/^@+/, '').toLowerCase()
    return normalized.length > 0 ? normalized : null
}

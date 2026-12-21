import type { TwitterProfileContentEntity } from '@app/common/features/page-interactions/types'

export type ResolveTwitterBotDashboardViewerInput = {
    tid?: string | null
}

export type ResolveTwitterBotDashboardViewerOutput =
    | {
          status: 'active'
          twitterHandle: string
          userId: string
          isReadOnly: true
          twitterProfile?: TwitterProfileContentEntity | null
      }
    | {
          status: 'claimed'
          twitterHandle: string
          isReadOnly: true
          twitterProfile?: TwitterProfileContentEntity | null
      }
    | {
          status: 'not-found'
          twitterHandle: string | null
          isReadOnly: true
          twitterProfile?: TwitterProfileContentEntity | null
      }

import type { FaviconDoc } from '@app/common/features/favicons/storage/types'

export type FetchFaviconInput = {
    domain: string
}

export type FetchFaviconOutput =
    | ({
          status: 'success'
          domain: string
      } & Omit<FaviconDoc, 'id' | 'created_at' | 'updated_at'>)
    | { status: 'not-found' | 'error'; domain: string }

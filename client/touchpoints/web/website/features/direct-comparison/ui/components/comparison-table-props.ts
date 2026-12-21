import type { ReactNode } from '@/features/core/logic/react-types'

export type ReusableComparisonTableRow =
    | {
          kind: 'group'
          key: string
          label: string
      }
    | {
          kind: 'row'
          key: string
          label: ReactNode
          memex: ReactNode
          competitor: ReactNode
      }
export type ReusableComparisonTableProps = {
    title: string
    caption?: string
    leftHeader: ReactNode
    leftHeaderAriaLabel?: string
    memexHeader: ReactNode
    competitorHeader: ReactNode
    rows: ReusableComparisonTableRow[]
}

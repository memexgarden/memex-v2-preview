import {
    useUICapabilities,
    type KindleDashboardImportModule,
} from '@/ui-scripts/ui-capabilities'

export type DashboardDroppedKindleImport = {
    fileName: string
    sourceText: string
    manualImportStartedAt: number
    previousManualImportStartedAt: number | null
}

export type DashboardKindleImportCapability = ReturnType<
    typeof useUICapabilities
>['kindleImport']
export type DashboardPreparedKindleImport = Awaited<
    ReturnType<KindleDashboardImportModule['prepareDashboardImport']>
>

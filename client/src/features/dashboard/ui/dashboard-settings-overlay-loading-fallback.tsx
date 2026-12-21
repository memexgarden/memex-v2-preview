import { Spinner } from '@/features/core/ui/coss/spinner'

export function DashboardSettingsOverlayLoadingFallback() {
    return (
        <div className="flex h-full min-h-0 flex-1 items-center justify-center p-8 text-muted-foreground">
            <Spinner className="size-5" aria-label="Loading settings" />
        </div>
    )
}

import { getBrowserDeviceInfoSnapshot } from '@/features/core/ui/browser-device-info'

export const shouldShowNativeTitle = (): boolean => {
    if (typeof window === 'undefined') {
        return true
    }

    return getBrowserDeviceInfoSnapshot().shouldUseHoverInteractions
}

export const getNativeTitle = (
    title: string | null | undefined,
): string | undefined => (title && shouldShowNativeTitle() ? title : undefined)

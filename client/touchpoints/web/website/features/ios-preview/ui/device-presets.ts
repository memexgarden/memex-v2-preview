import type { IosPreviewDevicePreset } from '../types'

export const DEFAULT_PREVIEW_SCALE = 0.35
export const IOS_EXPORT_BRIDGE_URL = 'http://127.0.0.1:4721/ios-preview/export'
export const IOS_EXPORT_REQUEST_TIMEOUT_MS = 240000
export const previewDeviceSetterKey = '__setIosPreviewDevicePreset'

export type DevicePreset = IosPreviewDevicePreset

export type PreviewDeviceConfig = {
    label: string
    thumbWidth: string
    thumbHeight: string
    thumbPadding: string
    previewWidth: number
    previewHeight: number
    pagePadding: number
    headerMaxWidth: number
    headerMarginTop: number
    titleFontSize: number
    subtitleFontSize: number
    logoSize: number
    logoGap: number
    frameWidthPercent: number
    mockWidth: number
    mockHeight: number
    shellPadding: number
    sideButtonTop: number
    notchWidth: number
    notchHeight: number
    dashboardTopOffset: number
    iframeBaseWidth: number
    iframeBaseHeight: number
    frameBottomOffset: number
}

export const PREVIEW_DEVICE_CONFIG: Record<DevicePreset, PreviewDeviceConfig> =
    {
        iphone: {
            label: 'iPhone',
            thumbWidth: '26px',
            thumbHeight: '37px',
            thumbPadding: '4px',
            previewWidth: 1284,
            previewHeight: 2778,
            pagePadding: 64,
            headerMaxWidth: 840,
            headerMarginTop: 200,
            titleFontSize: 128,
            subtitleFontSize: 45,
            logoSize: 90,
            logoGap: 42,
            frameWidthPercent: 0.9,
            mockWidth: 456,
            mockHeight: 942,
            shellPadding: 3.1,
            sideButtonTop: 14,
            notchWidth: 28,
            notchHeight: 2.5,
            dashboardTopOffset: 6,
            iframeBaseWidth: 390,
            iframeBaseHeight: 844,
            frameBottomOffset: -800,
        },
        ipad: {
            label: 'iPad',
            thumbWidth: '46px',
            thumbHeight: '31px',
            thumbPadding: '2px',
            previewWidth: 2064,
            previewHeight: 2752,
            pagePadding: 92,
            headerMaxWidth: 1340,
            headerMarginTop: 95,
            titleFontSize: 190,
            subtitleFontSize: 56,
            logoSize: 128,
            logoGap: 54,
            frameWidthPercent: 0.9,
            mockWidth: 1032,
            mockHeight: 1376,
            shellPadding: 2.2,
            sideButtonTop: 10,
            notchWidth: 16,
            notchHeight: 1.3,
            dashboardTopOffset: 3.2,
            iframeBaseWidth: 768,
            iframeBaseHeight: 1024,
            frameBottomOffset: -980,
        },
        ratio1024x500: {
            label: 'Android Preview',
            thumbWidth: '34px',
            thumbHeight: '22px',
            thumbPadding: '2px',
            previewWidth: 3072,
            previewHeight: 1500,
            pagePadding: 24,
            headerMaxWidth: 980,
            headerMarginTop: 62,
            titleFontSize: 56,
            subtitleFontSize: 22,
            logoSize: 52,
            logoGap: 26,
            frameWidthPercent: 0.9,
            mockWidth: 900,
            mockHeight: 400,
            shellPadding: 1.5,
            sideButtonTop: 0,
            notchWidth: 12,
            notchHeight: 1.2,
            dashboardTopOffset: 2.8,
            iframeBaseWidth: 900,
            iframeBaseHeight: 400,
            frameBottomOffset: -40,
        },
    }

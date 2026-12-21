import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type { IosPreviewDevicePreset } from '../types'
import { PREVIEW_DEVICE_CONFIG } from './device-presets'

export const DevicePresetButton = (props: {
    preset: IosPreviewDevicePreset
    label: string
    dimensions: string
    cameraClassName: string
    isSelected: boolean
    onSelect: (preset: IosPreviewDevicePreset) => void
}) => (
    <Button
        type="button"
        onClick={() => props.onSelect(props.preset)}
        aria-pressed={props.isSelected}
        data-export-device={props.preset}
        className="min-w-27 flex flex-col items-center"
    >
        <div className="w-13.5 h-10.5 flex items-center justify-center">
            <div
                className="relative border bg-card p-1"
                style={{
                    width: PREVIEW_DEVICE_CONFIG[props.preset].thumbWidth,
                    height: PREVIEW_DEVICE_CONFIG[props.preset].thumbHeight,
                }}
            >
                <div className="w-full h-full" />
                <div
                    className={cn('absolute left-1/2', props.cameraClassName)}
                />
            </div>
        </div>
        <span className="wrap-normal">{props.label}</span>
        <span className="wrap-normal">{props.dimensions}</span>
    </Button>
)

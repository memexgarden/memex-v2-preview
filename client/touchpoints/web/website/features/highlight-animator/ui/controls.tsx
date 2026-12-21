import { Button } from '@/features/core/ui/coss/button'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { DownloadIcon } from '@/features/icons'
import type { HighlightAnimatorStyle } from './export'
import type {
    AnimationStyleConfig,
    ExportOption,
    MarkupLayerMode,
    MarkupLayerModeConfig,
} from './logic'

export const COLOR_OPTIONS = [
    {
        id: '1',
        label: 'Yellow',
        value: '#f7d84a',
    },
    {
        id: '2',
        label: 'Coral',
        value: '#ff8b5c',
    },
    {
        id: '3',
        label: 'Green',
        value: '#8ce99a',
    },
    {
        id: '4',
        label: 'Blue',
        value: '#74c0fc',
    },
    {
        id: '5',
        label: 'Violet',
        value: '#d0bfff',
    },
]

export const TEXT_COLOR_OPTIONS = [
    {
        id: '11',
        label: 'Ink',
        value: '#111827',
    },
    {
        id: '12',
        label: 'White',
        value: '#ffffff',
    },
    {
        id: '13',
        label: 'Red',
        value: '#ef4444',
    },
    {
        id: '14',
        label: 'Blue',
        value: '#2563eb',
    },
    {
        id: '15',
        label: 'Green',
        value: '#15803d',
    },
]

export function StyleButton({
    onSelect,
    option,
    selectedStyle,
}: {
    option: AnimationStyleConfig
    selectedStyle: HighlightAnimatorStyle
    onSelect: (style: HighlightAnimatorStyle) => void
}) {
    return (
        <Button
            variant={selectedStyle === option.id ? 'default' : 'outline'}
            onClick={() => onSelect(option.id)}
            aria-pressed={selectedStyle === option.id}
            size={'sm'}
        >
            {option.label}
        </Button>
    )
}

export function LayerModeButton({
    onSelect,
    option,
    selectedMode,
}: {
    option: MarkupLayerModeConfig
    selectedMode: MarkupLayerMode
    onSelect: (mode: MarkupLayerMode) => void
}) {
    return (
        <Button
            variant={selectedMode === option.id ? 'default' : 'outline'}
            onClick={() => onSelect(option.id)}
            aria-pressed={selectedMode === option.id}
            size={'sm'}
        >
            {option.label}
        </Button>
    )
}

export function ExportButton({
    isDisabled,
    isLoading,
    onExport,
    option,
}: {
    option: ExportOption
    isDisabled: boolean
    isLoading: boolean
    onExport: () => void
}) {
    return (
        <LazyTooltip
            render={<span className="flex" />}
            disabled={option.isSupported}
            content={
                option.isSupported
                    ? undefined
                    : `${option.label} export is not supported in this browser.`
            }
        >
            <Button
                variant="outline"
                onClick={onExport}
                className="w-full"
                loading={isLoading}
                disabled={isDisabled}
                size={'sm'}
            >
                <DownloadIcon className="shrink-0" />
                {option.label}
            </Button>
        </LazyTooltip>
    )
}

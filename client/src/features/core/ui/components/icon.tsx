import { useIcons } from '@/features/icons/ui/provider'
import type { IconKeys } from '@/features/icons/types'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { useThemeState } from '@/features/ui-theme/provider'

export type IconProps = {
    size?: number | string
    originalImage?: boolean
    className?: string
} & ({ icon: IconKeys; filePath?: never } | { filePath: string; icon?: never })

export default function Icon({
    size = 24,
    originalImage,
    className,
    ...asset
}: IconProps) {
    const icons = useIcons()
    const { isDark } = useThemeState()
    const key = asset.icon
    const source = key ? icons[key] : asset.filePath
    const src =
        key || source?.startsWith('data:') || source?.startsWith('blob:')
            ? source
            : undefined
    if (!src) return null
    const original =
        originalImage === true &&
        !(key === 'xLogo' && !isDark) &&
        key !== 'apple' &&
        key !== 'macLogo'
    return original ? (
        <img
            aria-hidden="true"
            alt=""
            src={src}
            width={size}
            height={size}
            className={cn('shrink-0', className)}
            data-memex-original-image
        />
    ) : (
        <span
            aria-hidden="true"
            className={cn(
                'inline-block shrink-0 bg-current mask-center mask-contain mask-no-repeat',
                className,
            )}
            style={{
                width: size,
                height: size,
                maskImage: `url("${src}")`,
                WebkitMaskImage: `url("${src}")`,
            }}
        />
    )
}

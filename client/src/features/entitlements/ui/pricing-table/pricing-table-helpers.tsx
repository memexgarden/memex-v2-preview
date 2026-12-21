import type { FC, ReactNode } from 'react'
import Icon from '@/features/icons/icon'
import type { AvailablePlan } from '@app/common/features/entitlements/types'
import type { IconKeys } from '@/features/icons/types'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { CheckIcon } from '@/features/icons'

export type MeteredService = {
    icon: IconKeys
    label: string
    originalImage?: boolean
}

export const SELF_HOST_METERED_SERVICES: ReadonlyArray<MeteredService> = [
    { icon: 'youtubeLogo', label: 'YouTube', originalImage: true },
    { icon: 'tiktokLogo', label: 'TikTok', originalImage: true },
    { icon: 'linkedin', label: 'LinkedIn', originalImage: true },
    { icon: 'xLogo', label: 'X (Twitter), free with your own key' },
    { icon: 'instagramLogo', label: 'Instagram', originalImage: true },
    { icon: 'reddit', label: 'Reddit', originalImage: true },
    { icon: 'facebook', label: 'Facebook', originalImage: true },
]

interface PublicFeatureRowProps {
    children: ReactNode
}

export const PublicFeatureRow: FC<PublicFeatureRowProps> = ({ children }) => (
    <div>
        <span className="inline-flex items-center gap-2">
            <span className="inline-flex size-4.5 shrink-0 items-center justify-center">
                <CheckIcon size="12px" className="shrink-0" />
            </span>
            <span>{children}</span>
        </span>
    </div>
)

export const ServiceLogo: FC<MeteredService> = ({
    icon,
    label,
    originalImage,
}) => {
    return (
        <LazyTooltip
            delay={0}
            closeDelay={0}
            render={
                <span
                    role="img"
                    aria-label={label}
                    className="inline-flex items-center"
                >
                    <Icon icon={icon} size="16px" />
                </span>
            }
            disableHoverablePopup
            placement={'top'}
            offset={4}
            content={label}
        />
    )
}

export const formatCurrencyAmount = (amount: number) => {
    const roundedAmount = Math.round(amount * 100) / 100
    if (Number.isInteger(roundedAmount)) {
        return `$${roundedAmount}`
    }
    return `$${roundedAmount.toFixed(2).replace(/\.?0+$/, '')}`
}

export const getDiscountPercent = (plan: AvailablePlan): number | null =>
    plan.listAmount != null && plan.listAmount > plan.amount
        ? Math.round((1 - plan.amount / plan.listAmount) * 100)
        : null

import { Card } from '@/features/core/ui/coss/card'
import { Badge } from '@/features/core/ui/coss/badge'
import type { FC } from 'react'
import Icon from '@/features/icons/icon'
import { IconKeys } from '@/features/icons/types'
import pricingDataRaw from './pricing-data.json'
interface PricingData {
    viewAllFeatures: {
        title: string
        description: string
        features: {
            label: string
            icons?: string[]
            note?: string
            status?: string
        }[]
    }
}
const PRICING_DATA = pricingDataRaw as PricingData
const FEATURE_CATEGORIES: string[] = [
    'CONTENT',
    'INTELLIGENCE',
    'ANNOTATION',
    'SEARCH',
    'INTEGRATION',
    'MOBILE',
    'DEVELOPER',
    'SYNC',
]
export interface FeatureBentoProps {
    hideHeader?: boolean
    noBorder?: boolean
}
export const FeatureBento: FC<FeatureBentoProps> = ({
    hideHeader,
    noBorder,
}) => {
    const features = PRICING_DATA.viewAllFeatures.features
    const totalCols = 4
    return (
        <div className="flex w-full flex-col items-start overflow-visible mb-24 pt-8">
            {!hideHeader && (
                <header className="text-left mb-16 max-w-3xl">
                    <h3 className="italic mb-6 text-foreground">
                        {PRICING_DATA.viewAllFeatures.title}
                    </h3>
                    <p className="text-lg">
                        {PRICING_DATA.viewAllFeatures.description}
                    </p>
                </header>
            )}
            <div className="grid grid-cols-4 w-full border-y">
                {features.map((feature, index) => {
                    const isLastInRow = (index + 1) % totalCols === 0
                    const category = FEATURE_CATEGORIES[index] || ''
                    return (
                        <Card key={index} className="min-h-56">
                            <div className="flex flex-1 flex-col gap-4">
                                <span className="text-xs font-medium uppercase">
                                    {String(index + 1).padStart(2, '0')}
                                    {category && <> / {category}</>}
                                </span>
                                {feature.status &&
                                    feature.status !== 'active' && (
                                        <Badge>
                                            {feature.status.replace('-', ' ')}
                                        </Badge>
                                    )}
                                <span className="italic text-foreground">
                                    {feature.label}
                                </span>
                                <span className="text-xs uppercase">
                                    {feature.note}
                                </span>
                                {feature.icons && (
                                    <div className="flex gap-3 mt-auto">
                                        {feature.icons.map((icon) => (
                                            <Icon
                                                key={icon}
                                                icon={icon as IconKeys}
                                                size="18px"
                                            />
                                        ))}
                                    </div>
                                )}
                            </div>
                        </Card>
                    )
                })}
            </div>
        </div>
    )
}

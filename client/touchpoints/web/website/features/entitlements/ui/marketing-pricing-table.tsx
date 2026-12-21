import type { FC } from 'react'
import {
    PricingTable,
    type PricingTableProps,
} from '@/features/entitlements/ui/pricing-table'
import { isProduction } from '@app/common/utils/env'
import { useUIContext } from '@/ui-scripts/context-provider'
import { MarketingPricingLogic } from './marketing-pricing-logic'
import { useLogic } from '@/features/core/logic/use-logic'

type MarketingPricingTableProps = Omit<
    PricingTableProps,
    | 'createCheckout'
    | 'getEntitlements'
    | 'isProduction'
    | 'onLearnMore'
    | 'logger'
> & {
    autoResumePendingCheckout?: boolean
    createAuthenticatedCheckout?: PricingTableProps['createCheckout']
    getAuthenticatedEntitlements?: PricingTableProps['getEntitlements']
    onCompletePricing?: () => Promise<void>
}

export const MarketingPricingTable: FC<MarketingPricingTableProps> = ({
    onCompletePricing,
    ...props
}) => {
    const { bgModules, services } = useUIContext()
    const websiteInputs1: ConstructorParameters<
        typeof MarketingPricingLogic
    >[0]['initialInputs'] = {
        onCompletePricing,
        createAuthenticatedCheckout: props.createAuthenticatedCheckout,
        getAuthenticatedEntitlements: props.getAuthenticatedEntitlements,
        autoResumePendingCheckout: props.autoResumePendingCheckout,
    }
    const { logic } = useLogic({
        LogicClass: MarketingPricingLogic,
        deps: { auth: bgModules.auth, services: { logger: services.logger } },
        inputs: websiteInputs1,
    })

    return (
        <PricingTable
            logger={services.logger}
            {...props}
            checkoutNavigationMode="same-tab"
            createCheckout={logic.handleCreateCheckout}
            getEntitlements={logic.handleGetEntitlements}
            isProduction={isProduction(
                services?.runtimeConfig ?? { mode: 'production' },
            )}
            onLearnMore={logic.handleStartFree}
            onHelpClick={logic.handleHelpClick}
        />
    )
}

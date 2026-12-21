import type { FC, ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useLogic } from '@/features/core/logic/use-logic'
import type { OptionsContextType } from '@/options-script/types'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { CheckoutRouteLogic } from './checkout-route-logic'

export const CheckoutRoute: FC<{
    context: OptionsContextType
    loadingFallback: ReactNode
}> = ({ context, loadingFallback }) => {
    const location = useLocation()
    const navigate = useNavigate()
    const { state } = useLogic({
        LogicClass: CheckoutRouteLogic,
        deps: { bgModules: context.bgModules },
        inputs: { search: location.search },
    })

    if (state.checkoutError == null) {
        return loadingFallback
    }

    return (
        <main className="flex min-h-screen w-full items-center justify-center px-4 py-8">
            <div className="flex w-full max-w-md flex-col gap-4">
                <Alert variant="error">
                    <AlertDescription>{state.checkoutError}</AlertDescription>
                </Alert>
                <Button
                    variant="outline"
                    onClick={() => navigate('/dashboard?pricing=1')}
                >
                    Back to pricing
                </Button>
            </div>
        </main>
    )
}

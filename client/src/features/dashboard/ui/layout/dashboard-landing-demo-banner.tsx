import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { InfoIcon } from '@/features/icons'

export function DashboardLandingDemoBanner(props: {
    isSignupPending: boolean
    onSignup: () => void
}) {
    return (
        <Alert
            role="region"
            aria-label="Demo account"
            variant={'info'}
            className={
                'absolute z-100 top-0 right-0 left-0 flex h-12 items-center box-border max-sm:h-16'
            }
        >
            <div className="flex min-w-0 flex-1 items-center justify-center gap-4 max-sm:justify-between max-sm:gap-2">
                <AlertDescription
                    className={'inline-flex min-w-0 items-center'}
                >
                    <span className="inline-flex min-w-0 flex-col items-center gap-2">
                        <InfoIcon size="18px" className="shrink-0" />
                        <span>This is a demo account.</span>
                    </span>
                </AlertDescription>
                <Button
                    onClick={() => {
                        props.onSignup()
                    }}
                    variant={'default'}
                    size="sm"
                    aria-label="Sign up for Memex"
                    loading={props.isSignupPending}
                >
                    {'Sign up'}
                </Button>
            </div>
        </Alert>
    )
}

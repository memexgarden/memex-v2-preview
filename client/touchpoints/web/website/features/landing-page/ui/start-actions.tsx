import { Button } from '@/features/core/ui/coss/button'
import { AUTH_PATH } from '@/features/app-entry-points'

export function StartActions({ signUpOnly = false }: { signUpOnly?: boolean }) {
    return (
        <div className="mt-8 inline-grid grid-flow-col auto-cols-fr gap-3 sm:mt-10">
            <Button
                size="xl"
                render={<a href={AUTH_PATH} aria-label="Sign up" />}
            >
                Sign up
            </Button>
            {!signUpOnly && (
                <Button
                    size="xl"
                    variant="outline"
                    render={<a href="#pricing" aria-label="Self host" />}
                >
                    Self host
                </Button>
            )}
        </div>
    )
}

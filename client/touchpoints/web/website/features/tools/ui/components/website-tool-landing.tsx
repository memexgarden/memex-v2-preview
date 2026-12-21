import { Spinner } from '@/features/core/ui/coss/spinner'
import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
} from '@/features/core/ui/coss/input-group'
import { Button } from '@/features/core/ui/coss/button'
import { Alert } from '@/features/core/ui/coss/alert'
import type { FC } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import { WebsiteToolLandingLogic } from './website-tool-landing-logic'
import { GlobeIcon } from '@/features/icons'

export const WebsiteToolLanding: FC = () => {
    const runtimeWindow = typeof window === 'undefined' ? undefined : window
    const websiteInputs1: ConstructorParameters<
        typeof WebsiteToolLandingLogic
    >[0]['initialInputs'] = {
        window: runtimeWindow as Window,
    }
    const { logic, state } = useLogic({
        LogicClass: WebsiteToolLandingLogic,
        deps: {},
        inputs: websiteInputs1,
    })
    if (state.isAutoOpening) {
        return (
            <div
                role={'status'}
                aria-label={'Opening reader'}
                className="flex min-h-30 items-center justify-center"
            >
                <Spinner />
            </div>
        )
    }
    return (
        <form
            onSubmit={(event) => {
                event.preventDefault()
                logic.submit()
            }}
            className="flex flex-col gap-4"
        >
            <InputGroup>
                <InputGroupAddon>
                    <GlobeIcon
                        size={20}
                        aria-hidden="true"
                        className="shrink-0"
                    />
                </InputGroupAddon>
                <InputGroupInput
                    value={state.value}
                    placeholder="Paste website URL here..."
                    size="lg"
                    inputMode="url"
                    aria-label="Website URL"
                    onChange={(event) => logic.setValue(event.target.value)}
                />
                <InputGroupAddon align="inline-end">
                    <Button type="submit" size="sm">
                        Annotate
                    </Button>
                </InputGroupAddon>
            </InputGroup>
            {state.error ? (
                <Alert role="alert" variant="error">
                    {state.error}
                </Alert>
            ) : null}
        </form>
    )
}

import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
} from '@/features/core/ui/coss/input-group'
import { Button } from '@/features/core/ui/coss/button'
import { Alert } from '@/features/core/ui/coss/alert'
import InlineIcon from '@/features/icons/icon'
import type { FC } from 'react'
import type { YoutubeToolMode } from '../../types'
import { useLogic } from '@/features/core/logic/use-logic'
import { YoutubeToolLandingLogic } from './youtube-tool-landing-logic'
interface Props {
    mode: YoutubeToolMode
}
const MODE_COPY: Record<
    YoutubeToolMode,
    {
        placeholder: string
        button: string
        helper: string
    }
> = {
    transcript: {
        placeholder: 'Paste YouTube URL here...',
        button: 'Transcribe',
        helper: '',
    },
    summary: {
        placeholder: 'Paste YouTube URL here...',
        button: 'Summarize',
        helper: '',
    },
    notes: {
        placeholder: 'Paste YouTube URL here...',
        button: 'Take notes',
        helper: '',
    },
}
export const YoutubeToolLanding: FC<Props> = ({ mode }) => {
    const runtimeWindow = typeof window === 'undefined' ? undefined : window
    const websiteInputs1: ConstructorParameters<
        typeof YoutubeToolLandingLogic
    >[0]['initialInputs'] = {
        mode,
        window: runtimeWindow as Window,
    }
    const { logic, state } = useLogic({
        LogicClass: YoutubeToolLandingLogic,
        deps: {},
        inputs: websiteInputs1,
    })
    const copy = MODE_COPY[mode]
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
                    <InlineIcon
                        icon="youtubeLogo"
                        originalImage
                        size={20}
                        aria-hidden="true"
                    />
                </InputGroupAddon>
                <InputGroupInput
                    value={state.value}
                    placeholder={copy.placeholder}
                    size="lg"
                    inputMode="url"
                    aria-label="YouTube URL"
                    onChange={(event) => logic.setValue(event.target.value)}
                />
                <InputGroupAddon align="inline-end">
                    <Button type="submit" size="sm">
                        {copy.button}
                    </Button>
                </InputGroupAddon>
            </InputGroup>
            {state.error ? (
                <Alert role={'alert'} variant={'error'}>
                    {state.error}
                </Alert>
            ) : null}
            {copy.helper ? (
                <span className="text-muted-foreground">{copy.helper}</span>
            ) : null}
        </form>
    )
}

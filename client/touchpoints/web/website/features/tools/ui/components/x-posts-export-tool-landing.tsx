import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
} from '@/features/core/ui/coss/input-group'
import { Button } from '@/features/core/ui/coss/button'
import { Alert, AlertTitle } from '@/features/core/ui/coss/alert'
import { KeyDisplay } from '@/features/core/ui/components/key-display'
import type { FC, ReactNode } from 'react'
import Icon from '@/features/icons/icon'
import {
    XPostsExportToolLandingLogic,
    getNormalizedXPostCount,
} from './x-posts-export-tool-landing-logic'
import { useUIContext } from '@/ui-scripts/context-provider'
import { useLogic } from '@/features/core/logic/use-logic'
import { CheckIcon, CopyIcon, ExternalLinkIcon } from '@/features/icons'

export const XPostsExportToolLanding: FC = () => {
    const { services } = useUIContext()
    const websiteInputs1: ConstructorParameters<
        typeof XPostsExportToolLandingLogic
    >[0]['initialInputs'] = {
        clipboardService: services.clipboard,
    }
    const { logic, state } = useLogic({
        LogicClass: XPostsExportToolLandingLogic,
        deps: {},
        inputs: websiteInputs1,
    })
    const { copyError: error, postCountValue, status } = state
    const postCount = getNormalizedXPostCount(postCountValue)
    const renderStep = (marker: number, text: ReactNode) => (
        <li className="flex items-start gap-3">
            <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold text-foreground">
                {marker}
            </span>
            <p className="text-sm text-muted-foreground">{text}</p>
        </li>
    )
    return (
        <section className="mx-auto flex w-full max-w-160 flex-col gap-6 text-start">
            <ol className="grid gap-3">
                {renderStep(
                    1,
                    'Open your X profile, go to Posts, and choose the top or most-liked posts view.',
                )}
                {renderStep(
                    2,
                    <>
                        Copy one of the snippets below, open the Console on that
                        X tab with <KeyDisplay keys={['cmd', 'option', 'j']} />{' '}
                        on Mac or <KeyDisplay keys={['ctrl', 'shift', 'j']} />{' '}
                        on Windows/Linux, then paste it. You can also
                        right-click the page, choose Inspect, and open the
                        Console tab.
                    </>,
                )}
                {renderStep(
                    3,
                    'The snippet scrolls the ranked timeline and copies the selected number of post URLs or embed blocks.',
                )}
            </ol>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <InputGroup className="min-w-0 sm:flex-1">
                    <InputGroupAddon>
                        <Icon icon="twitterLogo" size={16} aria-hidden="true" />
                    </InputGroupAddon>
                    <InputGroupInput
                        value={postCountValue}
                        type="number"
                        size="lg"
                        placeholder="50"
                        aria-label="Number of X or Twitter posts to export"
                        onChange={(event) =>
                            logic.setPostCount(event.target.value)
                        }
                    />
                </InputGroup>
                <span className="text-sm font-semibold whitespace-nowrap text-foreground">
                    {postCount} posts selected
                </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Button
                    onClick={() => {
                        void logic.copySnippet('urls')
                    }}
                    size="lg"
                >
                    <CopyIcon className="shrink-0" />
                    Get URL list
                </Button>
                <Button
                    onClick={() => {
                        void logic.copySnippet('embeds')
                    }}
                    variant="outline"
                    size="lg"
                >
                    <ExternalLinkIcon className="shrink-0" />
                    Get as X embed HTML
                </Button>
            </div>

            {status ? (
                <Alert role="status" variant="success">
                    <CheckIcon size={16} className="shrink-0" />
                    <AlertTitle>{status}</AlertTitle>
                </Alert>
            ) : null}
            {error ? (
                <Alert role="alert" variant="error">
                    {error}
                </Alert>
            ) : null}
        </section>
    )
}

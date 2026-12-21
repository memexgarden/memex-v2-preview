import { Badge } from '@/features/core/ui/coss/badge'
import { Alert } from '@/features/core/ui/coss/alert'
import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
} from '@/features/core/ui/coss/input-group'
import { Button } from '@/features/core/ui/coss/button'
import { DropZone } from '@/features/core/ui/project-registry/drop-zone/drop-zone'
import { useRef, type FC } from 'react'
import { FullPageLoadingFallback } from '@/features/auth/ui/full-page-loading'
import { useLogic } from '@/features/core/logic/use-logic'
import { PdfToolLandingLogic } from './pdf-tool-landing-logic'
import { FileTextIcon, SmartphoneIcon } from '@/features/icons'

export const PdfToolLanding: FC = () => {
    const fileInputRef = useRef<HTMLInputElement>(null)
    const runtimeWindow = typeof window === 'undefined' ? undefined : window
    const websiteInputs1: ConstructorParameters<
        typeof PdfToolLandingLogic
    >[0]['initialInputs'] = {
        window: runtimeWindow as Window,
    }
    const { logic, state } = useLogic({
        LogicClass: PdfToolLandingLogic,
        deps: {},
        inputs: websiteInputs1,
    })
    return (
        <div className="mx-auto flex w-full max-w-105 flex-col items-stretch gap-4">
            <DropZone
                size="square"
                onClick={() => fileInputRef.current?.click()}
                onFilesDrop={(files) => logic.importPdfFile(files[0] ?? null)}
                loading={
                    state.importState === 'running' ||
                    state.importState === 'success'
                }
            >
                <span className="inline-flex size-19 items-center justify-center rounded-lg border bg-background">
                    <FileTextIcon
                        size={44}
                        aria-hidden="true"
                        className="shrink-0"
                    />
                </span>
                <span className="font-heading text-2xl font-semibold">
                    {state.importState === 'running' ||
                    state.importState === 'success'
                        ? 'Opening PDF...'
                        : 'Drop your PDF here'}
                </span>
                <span className="max-w-65 whitespace-normal text-muted-foreground">
                    Click to upload, highlight, annotate, discuss, and share.
                </span>
                <Badge variant="outline" size="lg">
                    <SmartphoneIcon
                        size={16}
                        aria-hidden="true"
                        className="shrink-0"
                    />
                    Works on mobile
                </Badge>
            </DropZone>
            <input
                ref={fileInputRef}
                id={'pdf-tool-file'}
                type={'file'}
                accept={'application/pdf,.pdf'}
                onChange={(event) => {
                    logic.importPdfFile(event.target.files?.[0] ?? null)
                    event.target.value = ''
                }}
                disabled={
                    state.importState === 'running' ||
                    state.importState === 'success'
                }
                className="sr-only"
            />
            {state.importError ? (
                <Alert role="alert" variant="error">
                    {state.importError}
                </Alert>
            ) : null}
        </div>
    )
}
export const PdfToolUrlForm: FC = () => {
    const runtimeWindow = typeof window === 'undefined' ? undefined : window
    const websiteInputs2: ConstructorParameters<
        typeof PdfToolLandingLogic
    >[0]['initialInputs'] = {
        window: runtimeWindow as Window,
        autoOpen: true,
    }
    const { logic, state } = useLogic({
        LogicClass: PdfToolLandingLogic,
        deps: {},
        inputs: websiteInputs2,
    })
    if (state.isAutoOpening) {
        return <FullPageLoadingFallback label="Loading PDF" />
    }
    const isOpening =
        state.importState === 'running' || state.importState === 'success'
    return (
        <form
            onSubmit={(event) => {
                event.preventDefault()
                logic.submitUrl()
            }}
            className="flex w-full max-w-110 flex-col gap-2"
        >
            <InputGroup>
                <InputGroupInput
                    value={state.url}
                    placeholder="Paste a PDF URL..."
                    inputMode="url"
                    aria-label="PDF URL"
                    disabled={isOpening}
                    onChange={(event) => logic.setUrl(event.target.value)}
                />
                <InputGroupAddon align="inline-end">
                    <Button type="submit" size="xs" disabled={isOpening}>
                        {isOpening ? 'Opening...' : 'Open PDF'}
                    </Button>
                </InputGroupAddon>
            </InputGroup>
            {state.importError ? (
                <Alert role="alert" variant="error">
                    {state.importError}
                </Alert>
            ) : null}
        </form>
    )
}

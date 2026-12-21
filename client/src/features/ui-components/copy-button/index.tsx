import { cn } from '@/features/core/ui/coss/lib/utils'
import { Button as ButtonComponent } from '@/features/core/ui/coss/button'
import { useLogic } from '@/features/core/logic/use-logic'
import { useUIContext } from '@/ui-scripts/context-provider'
import { CopyFeedbackLogic } from './logic'
import { CheckIcon, CopyIcon } from '@/features/icons'

export const CopyButtonWithFeedback = ({
    textToCopy,
    urlToOpen,
}: {
    textToCopy: string
    urlToOpen?: string
}) => {
    const { services, bgModules } = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: CopyFeedbackLogic,
        deps: { clipboard: services.clipboard, browserWindow: window },
        inputs: { textToCopy, urlToOpen },
        onError: (error) =>
            bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'Copy feedback Logic lifecycle',
                    errorClass: 'yellow',
                },
            }),
    })

    return (
        <ButtonComponent
            onClick={() => void logic.copy()}
            size={'sm'}
            className={cn('w-fit shrink-0', undefined)}
            variant={'outline'}
        >
            {state.isCopied ? (
                <CheckIcon className="shrink-0" />
            ) : (
                <CopyIcon className="shrink-0" />
            )}
            {state.isCopied ? 'Copied!' : urlToOpen ? 'Copy & open' : 'Copy'}
        </ButtonComponent>
    )
}

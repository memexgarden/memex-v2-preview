import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { Button } from '@/features/core/ui/coss/button'

import {
    Menu,
    MenuPopup,
    MenuItem,
} from '@/features/core/ui/components/responsive-menu'
import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'

import { useLogic } from '@/features/core/logic/use-logic'
import { useUIContext } from '@/ui-scripts/context-provider'
import type { EditorCopyFormat } from '../serialization'
import { EditorCopyLogic } from './editor-copy-logic'
import { CheckIcon, CopyIcon } from '@/features/icons'

type EditorCopyButtonProps = {
    logger: LoggerServiceInterface
    onCopy: (format: EditorCopyFormat) => void | Promise<void>
}

const COPY_FORMATS: { format: EditorCopyFormat; label: string }[] = [
    { format: 'markdown', label: 'Markdown' },
    { format: 'html', label: 'HTML' },
    { format: 'rich-text', label: 'Rich Text' },
]

export const EditorCopyButton = ({ onCopy, logger }: EditorCopyButtonProps) => {
    const { bgModules } = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: EditorCopyLogic,
        deps: {
            errorHandling: bgModules.errorHandling,
            services: { logger },
        },
        inputs: { onCopy },
    })

    const { setButtonElement } = logic
    const overlay = useResponsiveOverlay({
        kind: 'menu',
        isOpen: state.isOpen && state.copyState !== 'running',
        targetRef: state.buttonElement?.querySelector('button'),
        placement: 'bottom-end',
        onClose: logic.closeMenu,
    })
    return (
        <div
            ref={setButtonElement}
            role="presentation"
            data-result-card-interactive="true"
            onClick={logic.stopPropagation}
            onPointerDown={logic.stopPropagation}
        >
            <Button
                variant="ghost"
                loading={state.copyState === 'running'}
                disabled={state.copyState === 'running'}
                aria-label={state.isCopied ? 'Copied' : 'Copy'}
                size="icon-sm"
                onClick={logic.openMenu}
            >
                {state.isCopied ? (
                    <CheckIcon size="16px" className="shrink-0" />
                ) : (
                    <CopyIcon size="16px" className="shrink-0" />
                )}
            </Button>
            <Menu {...overlay.rootProps} modal={false}>
                <MenuPopup
                    anchor={state.buttonElement?.querySelector('button')}
                    {...overlay.positionProps}
                    portalProps={overlay.portalProps}
                    {...overlay.popupProps}
                    {...overlay.focusProps}
                    {...overlay.menuPopupProps}
                    data-result-card-interactive="true"
                    onClick={logic.stopPropagation}
                    onPointerDown={logic.stopPropagation}
                    aria-label="Copy format"
                    className="w-38"
                >
                    {COPY_FORMATS.map((copyFormat) => (
                        <MenuItem
                            key={copyFormat.format}
                            closeOnClick={false}
                            onClick={(event) =>
                                logic.handleMenuItemClick(
                                    event,
                                    copyFormat.format,
                                )
                            }
                        >
                            {copyFormat.label}
                        </MenuItem>
                    ))}
                </MenuPopup>
            </Menu>
        </div>
    )
}

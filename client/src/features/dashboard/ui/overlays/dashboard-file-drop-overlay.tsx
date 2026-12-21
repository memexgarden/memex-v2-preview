import { type ChangeEventHandler, type DragEventHandler, type Ref } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { useOverlay } from '@/features/core/ui/components/overlay'
import {
    Dialog,
    DialogPortal,
    DialogPrimitive,
} from '@/features/core/ui/coss/dialog'
import { Button } from '@/features/core/ui/coss/button'
import type { DashboardDisplayContext } from '../../action-bar/layout'
import { FileIcon, ForwardIcon } from '@/features/icons'

export function DashboardFileDropOverlay(props: {
    isDragActive: boolean
    isOpen: boolean
    dashboardContext: DashboardDisplayContext
    shadowRoot?: ShadowRoot
    isMobilePhone: boolean
    filePickerInputHolder: Ref<HTMLInputElement>
    onClose: () => void
    onOpenFilePicker: () => void
    onFilePickerChange: ChangeEventHandler<HTMLInputElement>
    onDragEnter: DragEventHandler<HTMLDivElement>
    onDragOver: DragEventHandler<HTMLDivElement>
    onDragLeave: DragEventHandler<HTMLDivElement>
    onDrop: DragEventHandler<HTMLDivElement>
}) {
    const { filePickerInputHolder } = props
    const isFileDropOverlayOpen = props.isOpen
    const dialogOverlay2 = useOverlay({
        kind: 'dialog',
        isOpen: props.isDragActive || isFileDropOverlayOpen,
        onClose: props.onClose,
        shouldClose: () => isFileDropOverlayOpen && (() => true)(),
        closeOnClickOutside: false,
        closeOnFocusOut: false,
        restoreFocus: !!isFileDropOverlayOpen,
        disableOverlayRegistration: !isFileDropOverlayOpen,
        portalContainer: props.shadowRoot,
        documentSurface:
            props.dashboardContext === 'sidebar' ? 'injected' : 'owned',
        zIndex: 1300,
    })
    if (!(props.isDragActive || isFileDropOverlayOpen)) {
        return null
    }
    return (
        <Dialog
            {...dialogOverlay2.rootProps}
            modal={!isFileDropOverlayOpen ? false : dialogOverlay2.modal}
            disablePointerDismissal
        >
            <DialogPortal {...dialogOverlay2.portalProps}>
                <div
                    data-memex-overlay="true"
                    className={
                        !isFileDropOverlayOpen
                            ? 'fixed inset-0 z-50 flex items-center justify-center pointer-events-none'
                            : 'fixed inset-0 z-50 flex items-center justify-center bg-background p-3'
                    }
                    {...(isFileDropOverlayOpen
                        ? dialogOverlay2.backdropProps
                        : {})}
                >
                    <DialogPrimitive.Popup
                        {...dialogOverlay2.popupProps}
                        {...dialogOverlay2.focusProps}
                        initialFocus={!!isFileDropOverlayOpen}
                        aria-label={'Add files'}
                        aria-labelledby={undefined}
                        role={'dialog'}
                        data-memex-overlay="true"
                        className={
                            'relative flex max-h-full min-h-0 max-w-full flex-col bg-popover text-popover-foreground pointer-events-auto'
                        }
                        onClick={(event) => {
                            event.stopPropagation()
                        }}
                    >
                        <div
                            role="presentation"
                            aria-hidden={
                                props.isDragActive ? 'true' : undefined
                            }
                            onClick={
                                isFileDropOverlayOpen
                                    ? props.onClose
                                    : undefined
                            }
                            onDragEnter={props.onDragEnter}
                            onDragOver={props.onDragOver}
                            onDragLeave={props.onDragLeave}
                            onDrop={props.onDrop}
                            className={cn(
                                'fixed inset-0 flex items-center justify-center p-6 sm:p-8 bg-muted',
                                isFileDropOverlayOpen
                                    ? 'pointer-events-auto'
                                    : 'pointer-events-none',
                            )}
                        >
                            <div
                                className={
                                    'w-full h-full flex flex-col items-center justify-center gap-6 p-8'
                                }
                            >
                                {props.isMobilePhone ? (
                                    <div
                                        className={
                                            'flex flex-col items-center gap-4'
                                        }
                                    >
                                        <ForwardIcon
                                            size="32px"
                                            className="shrink-0"
                                        />
                                        <h2 className={'m-0 text-foreground'}>
                                            Share any PDF or image with Memex
                                        </h2>
                                    </div>
                                ) : (
                                    <>
                                        <h2 className={'m-0 text-foreground'}>
                                            Drop any PDF or image
                                        </h2>
                                        <p className={'m-0'}>
                                            Analyze, index. Done.
                                        </p>
                                    </>
                                )}
                                {isFileDropOverlayOpen ? (
                                    <>
                                        <input
                                            type="file"
                                            aria-label="Choose PDF or image files"
                                            accept="application/pdf,.pdf,image/*"
                                            multiple
                                            onClick={(event) => {
                                                event.stopPropagation()
                                            }}
                                            onChange={props.onFilePickerChange}
                                            ref={filePickerInputHolder}
                                            className={'hidden'}
                                        />
                                        <Button
                                            onClick={(event) => {
                                                event.stopPropagation()
                                                props.onOpenFilePicker()
                                            }}
                                            className={'min-w-70 max-w-full'}
                                            variant={'default'}
                                            size="lg"
                                        >
                                            {<FileIcon className="shrink-0" />}
                                            {'Choose files'}
                                        </Button>
                                    </>
                                ) : null}
                            </div>
                        </div>
                    </DialogPrimitive.Popup>
                </div>
            </DialogPortal>
        </Dialog>
    )
}

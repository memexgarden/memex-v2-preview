import { useEffect } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import type { DashboardLogic } from '../dashboard-logic'
import type { DashboardInnerProps } from '../../types'
import { DashboardFileDropLogic } from '../dashboard-file-drop-logic'

export type DashboardFileDropParams = {
    props: DashboardInnerProps
    logic: DashboardLogic
    isFileDragActive: boolean
}

export function useDashboardFileDrop(params: DashboardFileDropParams) {
    const { props, isFileDragActive } = params
    const { logic: fileDropLogic, state: fileDropState } = useLogic({
        LogicClass: DashboardFileDropLogic,
        deps: {},
        inputs: {
            getIsFileDragActive: () => params.logic.state.isFileDragActive,
            setFileDragActive: params.logic.setFileDragActive,
            uploadDroppedFiles: params.logic.uploadDroppedFiles,
            events: props.events,
            kindleClippingsTool: props.bgModules.kindleClippingsTool,
        },
    })
    const isFileDropOverlayOpen = fileDropState.isFileDropOverlayOpen
    // Effect: window "keydown" listener that closes the file drop overlay on Escape while it is open or a file is dragged over.
    useEffect(() => {
        if (!isFileDropOverlayOpen && !isFileDragActive) {
            return
        }
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') {
                return
            }
            event.preventDefault()
            fileDropLogic.closeFileDropOverlay()
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => {
            window.removeEventListener('keydown', handleKeyDown)
        }
    }, [fileDropLogic, isFileDropOverlayOpen, isFileDragActive])
    return { fileDropLogic, fileDropState }
}

import { cva } from 'class-variance-authority'

export const sidebarContainerVariants = cva(
    ' bg-background flex flex-row border-l  min-w-0',
    {
        variants: {
            isResizing: { true: 'select-none', false: 'select-auto' },
            isMobile: {
                true: 'h-screen w-full! absolute top-0 left-0',
                false: '',
            },
        },
    },
)

export const mobileOverlayLayerVariants = cva(
    'absolute inset-0 flex flex-col min-h-0 w-full',
    {
        variants: {
            isActive: {
                true: 'opacity-100 visible pointer-events-auto z-1',
                false: 'opacity-0 invisible pointer-events-none z-0',
            },
        },
    },
)

export const resizeHandleVariants = cva(
    'absolute left-0 top-0 bottom-0 w-1.25 cursor-ew-resize z-50 select-none touch-none bg-transparent -translate-x-1/2 box-border before:absolute before:top-0 before:bottom-0 before:left-1/2 before:-translate-x-1/2 before:bg-muted hover:before:w-px',
    {
        variants: {
            hasLeftBorder: { true: 'before:w-px', false: 'before:w-0' },
        },
    },
)

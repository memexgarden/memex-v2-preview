import {
    createContext,
    forwardRef,
    useContext,
    type PropsWithChildren,
    type ReactNode,
} from 'react'
import type { MemexEditorProps, MemexEditorRef } from '@/features/editor/types'
import {
    MemexEditor,
    MemexEditorWithRuntime,
} from '@/ui-scripts/ui-capabilities'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { useLogic } from '@/features/core/logic/use-logic'
import { UnifiedComposer } from '@/features/shared-composer/ui/composer'
import {
    AnnotationEditorLogic,
    type AnnotationEditorReferenceSearchStateChange,
} from './logic'

const AnnotationEditorReferenceSearchContext = createContext<
    AnnotationEditorReferenceSearchStateChange | undefined
>(undefined)

export interface AnnotationEditorProps extends Omit<
    MemexEditorProps,
    'context' | 'onReferenceSearchStateChange'
> {
    runtime?: ExtUIContextType | null
    composerFooter?: ReactNode
}

export const AnnotationEditor = forwardRef<
    MemexEditorRef,
    AnnotationEditorProps
>(({ runtime, composerFooter, ...props }, ref) => {
    const onReferenceSearchStateChange = useContext(
        AnnotationEditorReferenceSearchContext,
    )
    const { logic } = useLogic({
        LogicClass: AnnotationEditorLogic,
        deps: {},
    })
    const editorProps: MemexEditorProps = logic.getEditorProps(
        props,
        onReferenceSearchStateChange,
    )

    const editor =
        runtime != null ? (
            <MemexEditorWithRuntime
                {...editorProps}
                ref={ref}
                runtime={runtime}
            />
        ) : (
            <MemexEditor {...editorProps} ref={ref} />
        )

    return props.editable === false ? (
        editor
    ) : (
        <UnifiedComposer mode="note-composer" footerOverride={composerFooter}>
            {editor}
        </UnifiedComposer>
    )
})

AnnotationEditor.displayName = 'AnnotationEditor'

export const AnnotationEditorReferenceSearchProvider = ({
    children,
    onReferenceSearchStateChange,
}: PropsWithChildren<{
    onReferenceSearchStateChange: AnnotationEditorReferenceSearchStateChange
}>) => (
    <AnnotationEditorReferenceSearchContext.Provider
        value={onReferenceSearchStateChange}
    >
        {children}
    </AnnotationEditorReferenceSearchContext.Provider>
)

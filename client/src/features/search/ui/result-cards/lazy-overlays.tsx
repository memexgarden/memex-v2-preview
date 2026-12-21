import type { ComponentProps } from 'react'
import type { ContentEntityTagPickerOverlayProps } from '@/features/content-entity-actions/types'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import type { TagPickerProps } from '@/features/tag-picker/types'
import {
    Alert,
    AlertAction,
    AlertDescription,
} from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { CircleXIcon } from '@/features/icons'
import {
    lazyContentEntityTagPickerOverlay,
    lazyResultCardActionMenu,
    lazyResultCardMobileActionSheet,
    lazyResultCardTemplateEditor,
    lazyTagPicker,
} from '@/ui-scripts/lazy-ui-modules'
import { useLazyUIModule } from '@/ui-scripts/ui-capabilities'
import type { ResultCardActionMenu } from './action-menu-overlays'
import type { ResultCardMobileActionSheetOverlayProps } from './mobile-action-sheet-overlay'
import type { ResultCardTemplateEditorOverlayProps } from './template-editor-overlay'

function LazyOverlayLoadError({
    message,
    onClose,
}: {
    message: string
    onClose?: () => void
}) {
    return (
        <div
            role="presentation"
            data-result-card-interactive="true"
            className="p-2"
            onClick={(event) => event.stopPropagation()}
        >
            <Alert variant="error">
                <CircleXIcon aria-hidden="true" />
                <AlertDescription>{message}</AlertDescription>
                {onClose != null ? (
                    <AlertAction>
                        <Button variant="outline" size="xs" onClick={onClose}>
                            {'Dismiss'}
                        </Button>
                    </AlertAction>
                ) : null}
            </Alert>
        </div>
    )
}

export function LazyResultCardTagPicker({
    errorHandling,
    ...props
}: TagPickerProps & {
    errorHandling?: ErrorHandlingBackgroundRemoteInterface
}) {
    const { module, loadError } = useLazyUIModule(
        lazyTagPicker,
        'Failed to load the tag picker',
        errorHandling,
    )
    if (module == null) {
        return loadError == null ? null : (
            <LazyOverlayLoadError
                message={loadError}
                onClose={props.onEscape}
            />
        )
    }
    const TagPickerComponent = module.TagPicker
    return <TagPickerComponent {...props} />
}

export function LazyResultCardTagPickerOverlay({
    errorHandling,
    ...props
}: ContentEntityTagPickerOverlayProps & {
    errorHandling?: ErrorHandlingBackgroundRemoteInterface
}) {
    const { module, loadError } = useLazyUIModule(
        lazyContentEntityTagPickerOverlay,
        'Failed to load the tag picker',
        errorHandling,
    )
    if (module == null) {
        return loadError == null ? null : (
            <LazyOverlayLoadError message={loadError} onClose={props.onClose} />
        )
    }
    const OverlayComponent = module.ContentEntityTagPickerOverlay
    return <OverlayComponent {...props} />
}

export function LazyResultCardActionMenu({
    errorHandling,
    ...props
}: ComponentProps<typeof ResultCardActionMenu> & {
    errorHandling?: ErrorHandlingBackgroundRemoteInterface
}) {
    const { module, loadError } = useLazyUIModule(
        lazyResultCardActionMenu,
        'Failed to load the card actions menu',
        errorHandling,
    )
    if (module == null) {
        return props.isOpen && loadError != null ? (
            <LazyOverlayLoadError message={loadError} onClose={props.onClose} />
        ) : null
    }
    const ActionMenuComponent = module.ResultCardActionMenu
    return <ActionMenuComponent {...props} />
}

export function LazyResultCardTemplateEditor({
    errorHandling,
    ...props
}: ResultCardTemplateEditorOverlayProps & {
    errorHandling?: ErrorHandlingBackgroundRemoteInterface
}) {
    const { module, loadError } = useLazyUIModule(
        lazyResultCardTemplateEditor,
        'Failed to load the template editor',
        errorHandling,
    )
    if (module == null) {
        return loadError == null ? null : (
            <LazyOverlayLoadError message={loadError} onClose={props.onClose} />
        )
    }
    const TemplateEditorComponent = module.ResultCardTemplateEditorOverlay
    return <TemplateEditorComponent {...props} />
}

export function LazyResultCardMobileActionSheet({
    errorHandling,
    ...props
}: ResultCardMobileActionSheetOverlayProps & {
    errorHandling?: ErrorHandlingBackgroundRemoteInterface
}) {
    const { module, loadError } = useLazyUIModule(
        lazyResultCardMobileActionSheet,
        'Failed to load the card action sheet',
        errorHandling,
    )
    if (module == null) {
        return loadError == null ? null : (
            <LazyOverlayLoadError message={loadError} onClose={props.onClose} />
        )
    }
    const MobileSheetComponent = module.ResultCardMobileActionSheetOverlay
    return <MobileSheetComponent {...props} />
}

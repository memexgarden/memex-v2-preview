import { useLogic } from '@/features/core/logic/use-logic'
import { Button } from '@/features/core/ui/coss/button'
import {
    Card,
    CardHeader,
    CardPanel,
    CardTitle,
} from '@/features/core/ui/coss/card'
import { Field, FieldLabel } from '@/features/core/ui/coss/field'
import { Form } from '@/features/core/ui/coss/form'
import { Input } from '@/features/core/ui/coss/input'
import {
    Dialog,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogPanel,
    DialogPopup,
    DialogTitle,
    useResponsiveDialog,
} from './index'
import { ResponsiveDialogExamplesLogic } from './examples-logic'

export function ResponsiveDialogExamples() {
    const { logic, state } = useLogic({
        LogicClass: ResponsiveDialogExamplesLogic,
        deps: {},
    })
    const dialog = useResponsiveDialog({
        isOpen: state.isOpen,
        onClose: logic.close,
    })
    return (
        <Card>
            <CardHeader>
                <CardTitle>
                    <h2>Responsive dialog</h2>
                </CardTitle>
            </CardHeader>
            <CardPanel>
                <Button variant="outline" onClick={logic.open}>
                    Rename view
                </Button>
                <Dialog {...dialog.rootProps}>
                    <DialogPopup
                        {...dialog.popupProps}
                        render={<Form onSubmit={logic.submit} />}
                    >
                        <DialogHeader>
                            <DialogTitle>Rename view</DialogTitle>
                            <DialogDescription>
                                Everyone with the link sees the new name.
                            </DialogDescription>
                        </DialogHeader>
                        <DialogPanel>
                            <Field>
                                <FieldLabel>Name</FieldLabel>
                                <Input defaultValue="Reading list" />
                            </Field>
                        </DialogPanel>
                        <DialogFooter>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={logic.close}
                            >
                                Cancel
                            </Button>
                            <Button type="submit">Rename</Button>
                        </DialogFooter>
                    </DialogPopup>
                </Dialog>
            </CardPanel>
        </Card>
    )
}

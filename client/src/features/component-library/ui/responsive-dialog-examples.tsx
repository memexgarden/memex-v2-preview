import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { Button } from "../../core/ui/coss/button.js";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "../../core/ui/coss/card.js";
import { Field, FieldLabel } from "../../core/ui/coss/field.js";
import { Form } from "../../core/ui/coss/form.js";
import { Input } from "../../core/ui/coss/input.js";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../../core/ui/registry/responsive-dialog/responsive-dialog.js";
import type { ComponentLibraryLogic } from "./component-library-logic.js";

export function ResponsiveDialogExamples({
  logic,
}: {
  logic: ComponentLibraryLogic;
}) {
  const state = useLogicState(logic);
  return (
    <section aria-label="Responsive dialog">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Responsive dialog</h2>
          </CardTitle>
          <CardDescription>
            The dialog of a product page. On a phone it is a bottom sheet with a
            handle, and a swipe down closes it.
          </CardDescription>
        </CardHeader>
        <CardPanel>
          <Dialog
            open={state.profileOpen}
            onOpenChange={(open) => logic.setProfileOpen(open)}
          >
            <DialogTrigger render={<Button variant="outline" />}>
              Edit profile
            </DialogTrigger>
            <DialogPopup>
              <DialogHeader>
                <DialogTitle>Edit profile</DialogTitle>
                <DialogDescription>
                  Other people see this name.
                </DialogDescription>
              </DialogHeader>
              <Form
                className="contents"
                onSubmit={(event) => {
                  event.preventDefault();
                  logic.setProfileOpen(false);
                }}
              >
                <DialogPanel className="grid gap-4">
                  <Field name="displayName">
                    <FieldLabel>Display name</FieldLabel>
                    <Input defaultValue="Ada Lovelace" />
                  </Field>
                  <Field name="username">
                    <FieldLabel>Username</FieldLabel>
                    <Input defaultValue="ada" />
                  </Field>
                  <UsernameRules />
                </DialogPanel>
                <DialogFooter>
                  <DialogClose render={<Button variant="ghost" />}>
                    Cancel
                  </DialogClose>
                  <Button type="submit">Save profile</Button>
                </DialogFooter>
              </Form>
            </DialogPopup>
          </Dialog>
        </CardPanel>
      </Card>
    </section>
  );
}

function UsernameRules() {
  return (
    <Dialog>
      <DialogTrigger
        render={<Button className="justify-self-start" variant="outline" />}
      >
        Username rules
      </DialogTrigger>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Username rules</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <p>Use 3 to 20 letters or numbers, with no spaces.</p>
        </DialogPanel>
        <DialogFooter variant="bare">
          <DialogClose render={<Button />}>Done</DialogClose>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

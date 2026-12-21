import { useRef } from "react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { Badge } from "../../core/ui/coss/badge.js";
import { Button } from "../../core/ui/coss/button.js";
import {
  Card,
  CardPanel,
  CardHeader,
  CardTitle,
} from "../../core/ui/coss/card.js";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../core/ui/coss/collapsible.js";
import {
  Dialog,
  DialogClose,
  DialogPopup,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../../core/ui/coss/dialog.js";
import {
  Menu,
  MenuPopup,
  MenuItem,
  MenuTrigger,
  MenuGroup,
  MenuGroupLabel,
  MenuSeparator,
} from "../../core/ui/coss/menu.js";
import {
  Popover,
  PopoverPopup,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "../../core/ui/coss/popover.js";
import type { ComponentLibraryLogic } from "./component-library-logic.js";

export function OverlayExamples({ logic }: { logic: ComponentLibraryLogic }) {
  const state = useLogicState(logic);
  const keepEditing = useRef<HTMLButtonElement>(null);

  return (
    <section aria-label="Menu, Collapsible, Dialog, Popover">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Menu, Collapsible, Dialog, Popover</h2>
          </CardTitle>
        </CardHeader>
        <CardPanel className="flex flex-col gap-3">
          <Dialog
            open={state.dialogOpen}
            onOpenChange={(open) =>
              open ? logic.openDialog() : logic.closeDialog()
            }
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Menu modal={false}>
                  <MenuTrigger render={<Button variant="outline" />}>
                    Actions <ChevronDownIcon />
                  </MenuTrigger>
                  <MenuPopup align="start" aria-label="Actions">
                    <MenuGroup>
                      <MenuGroupLabel>Invoice</MenuGroupLabel>
                      <MenuItem
                        onClick={() => logic.chooseMenuAction("Duplicate")}
                      >
                        Duplicate
                      </MenuItem>
                    </MenuGroup>
                    <MenuSeparator />
                    <MenuGroup>
                      <MenuGroupLabel>Manage</MenuGroupLabel>
                      <MenuItem
                        variant="destructive"
                        onClick={() => logic.chooseMenuAction("Remove")}
                      >
                        Remove
                      </MenuItem>
                    </MenuGroup>
                  </MenuPopup>
                </Menu>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <DialogTrigger render={<Button variant="outline" />}>
                  Discard changes
                </DialogTrigger>
              </div>
            </div>
            <DialogPopup initialFocus={keepEditing}>
              <DialogHeader>
                <DialogTitle>Discard the changes?</DialogTitle>
                <DialogDescription>
                  The changes you made are lost.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose
                  render={<Button ref={keepEditing} variant="outline" />}
                >
                  Keep editing
                </DialogClose>
                <DialogClose render={<Button variant="destructive" />}>
                  Discard
                </DialogClose>
              </DialogFooter>
            </DialogPopup>
          </Dialog>
          {state.lastMenuAction && (
            <p className="text-sm text-muted-foreground">
              Last menu action: {state.lastMenuAction}
            </p>
          )}
          <Collapsible
            open={state.historyOpen}
            onOpenChange={(open) => logic.setHistoryOpen(open)}
          >
            <CollapsibleTrigger render={<Button variant="ghost" />}>
              {state.historyOpen ? <ChevronDownIcon /> : <ChevronRightIcon />}
              History <Badge variant="secondary">2</Badge>
            </CollapsibleTrigger>
            <CollapsibleContent keepMounted>
              <p className="text-base leading-relaxed">
                Created on 1 November. Edited on 3 November.
              </p>
            </CollapsibleContent>
          </Collapsible>
          <Popover>
            <PopoverTrigger render={<Button variant="outline" />}>
              Invoice details
            </PopoverTrigger>
            <PopoverPopup align="start">
              <div className="flex flex-col gap-2">
                <PopoverTitle>Invoice details</PopoverTitle>
                <PopoverDescription>
                  Sent to Ada Lovelace on 3 November.
                </PopoverDescription>
              </div>
            </PopoverPopup>
          </Popover>
        </CardPanel>
      </Card>
    </section>
  );
}

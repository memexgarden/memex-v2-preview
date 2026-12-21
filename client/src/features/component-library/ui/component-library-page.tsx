import { Input } from "../../core/ui/coss/input.js";
import { RetainedFoldPanel } from "../../core/ui/registry/fold/retained-fold-panel.js";
import { Switch } from "../../core/ui/coss/switch.js";
import { useId, type ReactNode } from "react";
import { Label } from "../../core/ui/coss/label.js";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "../../core/ui/coss/alert.js";
import {
  InfoIcon,
  TriangleAlertIcon,
  CircleCheckIcon,
  CircleXIcon,
  StickyNoteIcon,
} from "lucide-react";
import { Spinner } from "../../core/ui/coss/spinner.js";
import { Skeleton } from "../../core/ui/coss/skeleton.js";
import {
  Card,
  CardPanel,
  CardHeader,
  CardTitle,
  CardDescription,
} from "../../core/ui/coss/card.js";
import { toastManager } from "../../core/ui/coss/toast.js";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../../core/ui/coss/empty.js";
import { Button } from "../../core/ui/coss/button.js";
import { useLogic } from "../../core/logic/use-logic.js";
import {
  BadgeExamples,
  ButtonExamples,
  TabsExamples,
} from "./control-examples.js";
import { ComponentLibraryLogic } from "./component-library-logic.js";
import { FieldExamples, FormExamples } from "./form-examples.js";
import { ContainerExamples } from "./container-examples.js";
import { OverlayExamples } from "./overlay-examples.js";
import { IconExamples } from "./icon-examples.js";
import { StandardPartExamples } from "./standard-part-examples.js";
import { ErrorHistoryExamples } from "./error-history-examples.js";
import { AudioExamples } from "./audio-examples.js";
import { MessagePanelExamples } from "./message-panel-examples.js";
import { QrCodeExamples } from "./qr-code-examples.js";
import { ResponsiveDialogExamples } from "./responsive-dialog-examples.js";

const DEPS = { storage: {}, services: {}, api: {} };

export function ComponentLibraryPage({
  sections,
  header,
}: { sections?: ReactNode; header?: ReactNode } = {}) {
  const shownHeader =
    header === undefined ? (
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1>Component library</h1>
          <p className="mt-1 text-muted-foreground">
            The shared components of the app. A page composes these, and has no
            styles of its own.
          </p>
        </div>
      </header>
    ) : (
      header
    );
  const emailSummaryId = useId();
  const textMessagesId = useId();
  const { logic, state } = useLogic({
    LogicClass: ComponentLibraryLogic,
    deps: DEPS,
  });

  return (
    <>
      {shownHeader}

      <section aria-label="Page layout">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Page layout</h2>
            </CardTitle>
          </CardHeader>
          <CardPanel>
            <p>
              The route layout supplies width and padding once. Each page
              supplies its heading and subtitle above the content and imports
              coss parts directly.
            </p>
          </CardPanel>
        </Card>
      </section>

      <ButtonExamples />

      <section aria-label="Badge, Alert, Empty, Spinner, Skeleton, Typography">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Badge, Alert, Empty, Spinner, Skeleton, Typography</h2>
            </CardTitle>
          </CardHeader>
          <CardPanel className="flex flex-col gap-3">
            <BadgeExamples />
            <output>
              <Alert role="presentation" variant="info">
                <InfoIcon aria-hidden="true" />
                <AlertTitle>{"Info"}</AlertTitle>
                <AlertDescription>
                  A fact the person should know.
                </AlertDescription>
              </Alert>
            </output>
            <output>
              <Alert role="presentation" variant="warning">
                <TriangleAlertIcon aria-hidden="true" />
                <AlertDescription>
                  A fact that can change what they do.
                </AlertDescription>
              </Alert>
            </output>
            <output>
              <Alert role="presentation" variant="success">
                <CircleCheckIcon aria-hidden="true" />
                <AlertDescription>An action finished.</AlertDescription>
              </Alert>
            </output>
            <Alert variant="error">
              <CircleXIcon aria-hidden="true" />
              <AlertDescription>An action failed.</AlertDescription>
            </Alert>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <StickyNoteIcon aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>No notes yet.</EmptyTitle>
                <EmptyDescription>
                  A description under a title.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
            <output className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner aria-hidden="true" />
              {"Loading the notes…"}
            </output>
            <output
              aria-label="Loading the summary"
              className="grid w-full gap-2"
            >
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-full" />
            </output>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  toastManager.add({
                    id: "example-toast",
                    title: "Changes saved",
                    type: "success",
                  });
                }}
              >
                Show toast
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  toastManager.update("example-toast", {
                    title: "Changes saved again",
                    type: "success",
                  });
                }}
              >
                Update toast
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  toastManager.add({
                    id: "example-action-toast",
                    title: "Note moved to the archive",
                    description:
                      "It no longer shows in your notes list or in search. You can bring it back from the archive at any time.",
                    type: "info",
                    actionProps: {
                      children: "Undo",
                      onClick: () => toastManager.close("example-action-toast"),
                    },
                  });
                }}
              >
                Show toast with action
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">
              Written on 3 November
            </p>
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Recent notes
            </p>
          </CardPanel>
        </Card>
      </section>

      <TabsExamples
        filter={state.filter}
        onFilterChange={(filter) => logic.chooseFilter(filter)}
      />

      <FieldExamples logic={logic} />
      <FormExamples logic={logic} />

      <ContainerExamples />
      <OverlayExamples logic={logic} />

      <section aria-label="Settings fields">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Notifications</h2>
            </CardTitle>
            <CardDescription>How the app reaches you.</CardDescription>
          </CardHeader>
          <CardPanel className="flex flex-col gap-3">
            <div className="flex items-start gap-2">
              <Switch defaultChecked id={emailSummaryId} />
              <div className="flex flex-col gap-1">
                <Label htmlFor={emailSummaryId}>Email summary</Label>
                <p className="text-muted-foreground text-xs">
                  One email each week.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <Switch id={textMessagesId} />
              <div className="flex flex-col gap-1">
                <Label htmlFor={textMessagesId}>Text messages</Label>
                <p className="text-muted-foreground text-xs">
                  Updates sent to your phone.
                </p>
              </div>
            </div>
          </CardPanel>
        </Card>
      </section>

      <IconExamples />
      <StandardPartExamples logic={logic} />
      <AudioExamples logic={logic} />
      <section aria-label="RetainedFoldPanel">
        <Card>
          <CardPanel>
            <RetainedFoldPanel
              open={state.retainedOpen}
              onOpenChange={(open) => logic.setRetainedOpen(open)}
              trigger={<Button variant="ghost">RetainedFoldPanel</Button>}
            >
              <Input
                aria-label="Draft"
                placeholder="Type here, fold and reopen"
              />
            </RetainedFoldPanel>
          </CardPanel>
        </Card>
      </section>
      <ResponsiveDialogExamples logic={logic} />
      <MessagePanelExamples />
      <QrCodeExamples />
      <ErrorHistoryExamples />
      {sections}
    </>
  );
}

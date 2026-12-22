import { NotesListLoadingState } from "./notes-list-loading-state";
import { CardPanel } from "@/features/core/ui/coss/card";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { Fragment } from "react";
import { useOverlay } from "@/features/core/ui/components/overlay";
import { Textarea } from "@/features/core/ui/coss/textarea";
import { Group, GroupSeparator } from "@/features/core/ui/coss/group";
import { Button } from "@/features/core/ui/coss/button";
import { Alert } from "@/features/core/ui/coss/alert";
import { MessagePanel } from "@/features/core/ui/components/message-panel";
import { Badge } from "@/features/core/ui/coss/badge";
import { Card } from "@/features/core/ui/coss/card";
import { useLogic } from "@/features/core/logic/use-logic";
import {
  NamedEntityAssociationsPanelLogic,
  type NamedEntityAssociationsPanelLogicProps,
} from "./named-entity-associations-panel-logic";
import type {
  NamedEntityAssociation,
  NamedEntityFeedbackType,
} from "@app/common/features/named-entities/types";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogFooter,
} from "@/features/core/ui/coss/dialog";
import { Field, FieldLabel } from "@/features/core/ui/coss/field";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { CircleAlertIcon, XIcon } from "@/features/icons/ui";

const NAMED_ENTITY_FEEDBACK_OPTIONS: Array<{
  type: NamedEntityFeedbackType;
  label: string;
}> = [
  { type: "wrong_entity", label: "Wrong entity" },
  { type: "not_present", label: "Not present in content" },
  { type: "wrong_kind", label: "Wrong type" },
  { type: "duplicate_entity", label: "Duplicate entity" },
  { type: "other", label: "Other" },
];
const NAMED_ENTITY_FEEDBACK_THANKS =
  "Thanks for your feedback. We will use this to improve.";

export type NamedEntityFeedbackSubmitter = (params: {
  contentEntityId: string;
  namedEntityId: string;
  feedbackType: NamedEntityFeedbackType;
  details?: string;
}) => Promise<void>;

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : fallback;
}

function getNamedEntityCertaintyLabel(
  certainty: NamedEntityAssociation["extractionCertainty"],
): string {
  switch (certainty) {
    case "likely":
      return "Likely association";
    case "uncertain":
      return "Uncertain association";
    case "unlikely":
      return "Unlikely association";
  }
}

function getNamedEntityMentionCountLabel(count: number): string {
  return `${count} ${count === 1 ? "mention" : "mentions"} found`;
}

export const NamedEntityAssociationsPanel = (props: {
  contentEntityId: string;
  associations: NamedEntityAssociation[];
  loadState: TaskState;
  loadError: string | null;
  onSubmitFeedback?: NamedEntityFeedbackSubmitter;
}) => {
  const context = useUIContext();
  const ownedLogicInputs5: NamedEntityAssociationsPanelLogicProps = {
    contentEntityId: props.contentEntityId,
    onSubmitFeedback: props.onSubmitFeedback,
    getErrorMessage,
    successMessage: NAMED_ENTITY_FEEDBACK_THANKS,
    browserWindow: typeof window === "undefined" ? null : window,
  };
  const { logic, state } = useLogic({
    LogicClass: NamedEntityAssociationsPanelLogic,
    deps: {},
    inputs: ownedLogicInputs5,
  });
  const { feedbackDetailsTextAreaRef } = logic;

  const dialogBinding0 = useOverlay({
    kind: "dialog",
    isOpen: state.reportingAssociation != null,
    onClose: logic.closeReportDialog,
    documentSurface: context.shadowRoot != null ? "injected" : "owned",
    shouldClose: () => state.submitReportState !== "running",
  });
  if (props.loadState === "pristine" || props.loadState === "running") {
    return <NotesListLoadingState />;
  }
  if (props.loadState === "error") {
    return (
      <Alert
        data-feature-part="NamedEntityLoadError"
        variant="error"
        className="m-2"
      >
        {props.loadError}
      </Alert>
    );
  }
  if (props.associations.length === 0) {
    return <MessagePanel size="compact" title="No named entities yet" />;
  }

  const expandedAssociation =
    props.associations.find(
      (association) =>
        association.namedEntity.id === state.expandedNamedEntityId,
    ) ?? null;

  return (
    <div
      data-feature-part="NamedEntityPanel"
      className="flex min-w-0 flex-col gap-3 p-2"
      data-testid="notes-named-entities-panel"
    >
      {state.successMessage != null && (
        <Alert data-feature-part="NamedEntityReportSuccess" role="status">
          {state.successMessage}
        </Alert>
      )}
      <div
        data-feature-part="NamedEntitySection"
        className="flex flex-col items-stretch gap-2 min-w-0"
      >
        <div
          data-feature-part="NamedEntityPillCloud"
          className="flex min-w-0 flex-wrap items-center gap-2"
        >
          {props.associations.map((association) => {
            const isExpanded =
              state.expandedNamedEntityId === association.namedEntity.id;
            return (
              <Group
                data-feature-part="NamedEntityPill"
                key={association.namedEntity.id}
                aria-label={association.namedEntity.canonicalName}
                className="min-w-0 max-w-full"
              >
                <Button
                  data-feature-part="NamedEntityPillMainButton"
                  className="min-w-0 shrink"
                  variant={isExpanded ? "secondary" : "outline"}
                  size="sm"
                  type="button"
                  aria-expanded={isExpanded}
                  aria-label={`Show ${association.namedEntity.canonicalName} details`}
                  onClick={() => logic.toggleExpandedAssociation(association)}
                >
                  <span
                    data-feature-part="NamedEntityPillText"
                    className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap"
                  >
                    {association.namedEntity.canonicalName}
                  </span>
                  <Badge
                    data-feature-part="NamedEntityKindLabel"
                    variant="secondary"
                  >
                    {association.namedEntity.kind}
                  </Badge>
                </Button>
                {props.onSubmitFeedback != null && (
                  <Fragment>
                    <GroupSeparator />
                    <Button
                      data-feature-part="NamedEntityReportButton"
                      variant="outline"
                      size="icon-sm"
                      type="button"
                      aria-label={`Report ${association.namedEntity.canonicalName} association`}
                      title="Report wrong association"
                      onClick={(event) =>
                        logic.openReportDialog(association, event)
                      }
                    >
                      <CircleAlertIcon className="shrink-0" />
                    </Button>
                  </Fragment>
                )}
              </Group>
            );
          })}
        </div>
        {expandedAssociation != null && (
          <Card
            data-feature-part="NamedEntityEvidencePanel"
            className="min-w-0"
            data-testid="named-entity-evidence-panel"
          >
            <CardPanel>
              <div
                data-feature-part="NamedEntityEvidenceHeader"
                className="flex items-center gap-2 min-w-0"
              >
                <div
                  data-feature-part="NamedEntityEvidenceTitle"
                  className="min-w-0 overflow-hidden text-ellipsis"
                >
                  {expandedAssociation.namedEntity.canonicalName}
                </div>
                <span data-feature-part="NamedEntityEvidenceMeta">
                  {getNamedEntityCertaintyLabel(
                    expandedAssociation.extractionCertainty,
                  )}
                </span>
                <span data-feature-part="NamedEntityEvidenceMeta">
                  {getNamedEntityMentionCountLabel(
                    expandedAssociation.evidenceCount,
                  )}
                </span>
              </div>
            </CardPanel>
          </Card>
        )}
      </div>
      {state.reportingAssociation != null && (
        <Dialog {...dialogBinding0.rootProps} {...dialogBinding0.modalProps}>
          <DialogPopup
            portalProps={dialogBinding0.portalProps}
            {...dialogBinding0.popupProps}
            {...dialogBinding0.focusProps}
            data-feature-part="NamedEntityReportDialog"
            data-testid="named-entity-report-dialog"
            showCloseButton={false}
          >
            <DialogHeader data-feature-part="NamedEntityReportHeader">
              <div className="flex items-center justify-between gap-2">
                <DialogTitle data-feature-part="NamedEntityReportTitle">
                  Report association
                </DialogTitle>
                <Button
                  data-feature-part="NamedEntityReportCloseButton"
                  type="button"
                  aria-label="Close report dialog"
                  onClick={logic.closeReportDialog}
                  variant="ghost"
                  size="icon-sm"
                >
                  <XIcon className="shrink-0" />
                </Button>
              </div>
              <DialogDescription
                data-feature-part="NamedEntityReportEntityName"
                className="wrap-anywhere"
              >
                {state.reportingAssociation.namedEntity.canonicalName}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <div className="flex min-w-0 flex-col gap-4">
                <div
                  data-feature-part="NamedEntityReportOptions"
                  className="flex flex-col gap-2"
                >
                  {NAMED_ENTITY_FEEDBACK_OPTIONS.map((option) => (
                    <Button
                      data-feature-part="NamedEntityReportOption"
                      variant={
                        state.feedbackType === option.type
                          ? "secondary"
                          : "outline"
                      }
                      aria-pressed={state.feedbackType === option.type}
                      key={option.type}
                      type="button"
                      onClick={() => logic.setFeedbackType(option.type)}
                    >
                      {option.label}
                    </Button>
                  ))}
                </div>
                <Field
                  data-feature-part="NamedEntityReportDetailsField"
                  name="details"
                  invalid={
                    state.submitReportError != null &&
                    state.feedbackType === "other" &&
                    state.feedbackDetails.trim().length === 0
                  }
                >
                  <FieldLabel data-feature-part="NamedEntityReportDetailsLabel">
                    Details
                    {state.feedbackType === "other" ? " required" : ""}
                  </FieldLabel>
                  <Textarea
                    onKeyDown={(event) => event.stopPropagation()}
                    value={state.feedbackDetails}
                    placeholder="Add context"
                    size="sm"
                    rows={3}
                    onChange={(event) =>
                      logic.setFeedbackDetails(event.target.value)
                    }
                    ref={feedbackDetailsTextAreaRef}
                    disabled={state.submitReportState === "running"}
                    required={state.feedbackType === "other"}
                  />
                </Field>
                {state.submitReportError != null && (
                  <Alert
                    data-feature-part="NamedEntityReportError"
                    variant="error"
                  >
                    {state.submitReportError}
                  </Alert>
                )}
              </div>
            </DialogPanel>
            <DialogFooter data-feature-part="NamedEntityReportFooter">
              <Button
                variant="outline"
                size="sm"
                onClick={logic.closeReportDialog}
                disabled={state.submitReportState === "running"}
              >
                Cancel
              </Button>
              <Button
                variant="default"
                size="sm"
                aria-label="Report association"
                loading={state.submitReportState === "running"}
                onClick={() => void logic.submitReport()}
              >
                Report
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      )}
    </div>
  );
};

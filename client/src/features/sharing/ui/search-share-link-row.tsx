import { type ComponentProps, type FC, useId } from "react";
import type { SharedSearchLinkListItem } from "@app/common/features/sharing/types";
import { Alert, AlertDescription } from "@/features/core/ui/coss/alert";
import { Button } from "@/features/core/ui/coss/button";
import { Input } from "@/features/core/ui/coss/input";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { focusOnMount } from "@/features/core/ui/focus-on-mount";
import { CheckIcon, CircleXIcon, PenIcon, XIcon } from "@/features/icons/ui";
import type { LinkField } from "./search-share-modal-logic";
import { buildExistingLinkSummary } from "./search-share-summary";

interface SharedLinkFieldEditing {
  isEditing: boolean;
  /** The save of this field runs or waits. */
  isSaving: boolean;
  draft: string;
  onDraftChange: (value: string) => void;
  onKeyDown: ComponentProps<typeof Input>["onKeyDown"];
  onEdit: () => void;
  onSave: () => void;
  onCancel: () => void;
}

const FIELDS: LinkField[] = ["title", "description"];

/** One public link with its editable title and description. */
export const SearchShareLinkRow: FC<{
  link: SharedSearchLinkListItem;
  url: string;
  isDeleting: boolean;
  /** The fields whose last save failed. */
  failedFields: LinkField[];
  /** A save of this link runs, so neither field takes another one. */
  isLocked: boolean;
  titleField: SharedLinkFieldEditing;
  descriptionField: SharedLinkFieldEditing;
  onCopy: () => void;
  onDelete: () => void;
}> = ({
  link,
  url,
  isDeleting,
  failedFields,
  isLocked,
  titleField,
  descriptionField,
  onCopy,
  onDelete,
}) => {
  const errorId = useId();
  const errorIdOf = (field: LinkField) =>
    failedFields.includes(field) ? errorId : undefined;
  return (
    <div
      className={cn("flex flex-col items-stretch gap-2.5", undefined)}
      style={undefined}
    >
      <div
        className={cn("flex items-start justify-between gap-3", undefined)}
        style={undefined}
      >
        <div className={cn("flex-1 min-w-0", undefined)} style={undefined}>
          <SharedLinkField
            name="title"
            value={link.title}
            placeholder="Untitled link"
            isLocked={isLocked}
            errorId={errorIdOf("title")}
            {...titleField}
          />
          <SharedLinkField
            name="description"
            value={link.description}
            placeholder="No description"
            valueClassName="text-muted-foreground"
            isLocked={isLocked}
            errorId={errorIdOf("description")}
            {...descriptionField}
          />
          {buildExistingLinkSummary(link.definition) ? (
            <span className={cn(undefined, "text-muted-foreground")}>
              {buildExistingLinkSummary(link.definition)}
            </span>
          ) : null}
        </div>
        <span className={cn(undefined, "text-muted-foreground")}>
          {new Date(link.createdAt).toLocaleString()}
        </span>
      </div>
      {failedFields.length > 0 ? (
        <Alert id={errorId} variant="error" role="alert">
          <CircleXIcon aria-hidden="true" />
          <AlertDescription>
            {`Could not save the ${FIELDS.filter((field) => failedFields.includes(field)).join(" and the ")}. Try again. If it fails again, reload the page.`}
          </AlertDescription>
        </Alert>
      ) : null}
      <div
        className={cn("flex items-center gap-2", "max-sm:flex-wrap", undefined)}
        style={undefined}
      >
        <div className={cn("flex-1 min-w-0", undefined)} style={undefined}>
          <Input
            aria-label="Shared search URL"
            value={url}
            size="sm"
            disabled
            onChange={(event) => undefined}
          />
        </div>
        <Button onClick={onCopy} variant={"outline"}>
          {"Copy"}
        </Button>
        <Button onClick={onDelete} loading={isDeleting} variant={"destructive"}>
          {"Revoke"}
        </Button>
      </div>
    </div>
  );
};

const SharedLinkField: FC<
  SharedLinkFieldEditing & {
    name: LinkField;
    value: string | undefined;
    placeholder: string;
    valueClassName?: string;
    isLocked: boolean;
    /** The message of the failed save of this field. */
    errorId: string | undefined;
  }
> = ({
  name,
  value,
  placeholder,
  valueClassName,
  isEditing,
  isSaving,
  isLocked,
  errorId,
  draft,
  onDraftChange,
  onKeyDown,
  onEdit,
  onSave,
  onCancel,
}) => (
  <div className={cn("flex items-center gap-2", undefined)} style={undefined}>
    {isEditing ? (
      <Input
        ref={focusOnMount}
        aria-label={`Shared link ${name}`}
        aria-invalid={errorId !== undefined || undefined}
        aria-describedby={errorId}
        value={draft}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        className={cn("flex-1 min-w-0", undefined)}
        onChange={(event) => onDraftChange(event.target.value)}
      />
    ) : (
      <span data-placeholder={!value?.trim()} className={valueClassName}>
        {value?.trim() || placeholder}
      </span>
    )}
    <div
      className={cn("inline-flex items-center gap-1 flex-none", undefined)}
      style={undefined}
    >
      {isEditing ? (
        <>
          <Button
            aria-label={`Save ${name}`}
            onClick={onSave}
            disabled={isLocked}
            variant={"ghost"}
            size={"sm"}
          >
            {
              <>
                {isSaving ? (
                  <Spinner />
                ) : (
                  <CheckIcon size="12px" className="shrink-0" />
                )}
              </>
            }
          </Button>
          <Button
            aria-label={`Cancel ${name} edit`}
            onClick={onCancel}
            disabled={isLocked}
            variant={"ghost"}
            size={"sm"}
          >
            {
              <>
                <XIcon size="12px" className="shrink-0" />
              </>
            }
          </Button>
        </>
      ) : (
        <Button
          aria-label={`Edit ${name}`}
          onClick={onEdit}
          variant={"ghost"}
          size={"sm"}
        >
          {
            <>
              <PenIcon size="12px" className="shrink-0" />
            </>
          }
        </Button>
      )}
    </div>
  </div>
);

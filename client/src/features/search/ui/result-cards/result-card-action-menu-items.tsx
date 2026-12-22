import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import type { ResultCardNotesAction } from "./result-card-types";
import type { ResultCardLogicState } from "./logic-state";
import type { ResultTemplateContentType } from "@app/common/features/result-templates/types";
import type { ResultCardActions } from "./logic-state";
import { SearchResultEntity } from "../search-container/logic";
import { type ShortcutActionId } from "@app/common/features/users/types";
import { IconSource } from "@/features/icons/types";
import { type ListMenuItem } from "./action-menu-overlays";
import { type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { getEntityShareTitle } from "./logic";
import { ResultCardShellLogic } from "./result-card-shell-logic";
import { ResultCardNotesActionIcon } from "./note-presence";
import {
  AudioLinesIcon,
  BotIcon,
  CheckIcon,
  CopyIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  GlobeIcon,
  HashIcon,
  HeartIcon,
  HighlighterIcon,
  LockKeyholeIcon,
  PlusIcon,
  Share2Icon,
  SquarePenIcon,
  Trash2Icon,
  UsersIcon,
} from "@/features/icons/ui";

type ResultCardMenuItem = {
  id: string;
  label: string;
  icon?: IconSource;
  iconComponent?: ReactNode;
  hotkeys?: string[];
  isDisabled?: boolean;
  title?: string;
  variant?: ListMenuItem["variant"];
  secondaryAction?: ListMenuItem["secondaryAction"];
  onHotkey?: () => void | Promise<void>;
  onClick: (event: MouseEvent<HTMLElement>) => void;
};

export const buildResultCardActionMenu = ({
  logic,
  shouldUseUnsavedActionMenu,
  canSaveForeignAnnotation,
  isForeignAnnotationSaved,
  canonicalResultContentId,
  notesReferenceCacheKey,
  resultActions,
  entity,
  shouldDisablePdfReferenceActions,
  actionTargetContentId,
  getTransferInput,
  openYoutubeTranscript,
  handleCopyAction,
  onCopyEmbedLink,
  canChangeAnnotationPrivacy,
  onDelete,
  onEdit,
  canEditAnnotation,
  state,
  isAddingToChatGpt,
  getConfiguredActionHotkey,
  isMultiSelected,
  runSelectAction,
  canShowAnnotateAction,
  canShowNotesAction,
  notesAction,
  canShowAssociatedEntitiesAction,
  canShowYoutubeTranscriptAction,
  resultTemplateContentType,
}: {
  logic: ResultCardShellLogic;
  shouldUseUnsavedActionMenu: boolean;
  canSaveForeignAnnotation: boolean;
  isForeignAnnotationSaved: boolean;
  canonicalResultContentId: string;
  notesReferenceCacheKey: string;
  resultActions: ResultCardActions | undefined;
  entity: SearchResultEntity;
  shouldDisablePdfReferenceActions: boolean;
  actionTargetContentId: string;
  getTransferInput: () => Parameters<
    ResultCardShellLogic["addToChatGpt"]
  >[0]["transferInput"];
  openYoutubeTranscript: (event?: MouseEvent | PointerEvent) => void;
  handleCopyAction: (event?: MouseEvent) => Promise<void>;
  onCopyEmbedLink: (() => Promise<boolean>) | undefined;
  canChangeAnnotationPrivacy: boolean;
  onDelete: (() => void) | undefined;
  onEdit: (() => void) | undefined;
  canEditAnnotation: boolean;
  state: ResultCardLogicState;
  isAddingToChatGpt: boolean;
  getConfiguredActionHotkey: (actionId: ShortcutActionId) => string[];
  isMultiSelected: boolean | undefined;
  runSelectAction: (event?: MouseEvent) => void;
  canShowAnnotateAction: boolean;
  canShowNotesAction: boolean;
  notesAction: ResultCardNotesAction;
  canShowAssociatedEntitiesAction: boolean;
  canShowYoutubeTranscriptAction: boolean;
  resultTemplateContentType: ResultTemplateContentType | null;
}) => {
  const runSaveAction = () =>
    logic.runSaveAction({
      shouldUseUnsavedActionMenu,
      canSaveForeignAnnotation,
      isForeignAnnotationSaved,
      canonicalResultContentId,
    });
  const runNotesAction = () => {
    logic.openNotes({
      entityId: notesReferenceCacheKey,
      showNotes: resultActions?.showNotes,
    });
  };
  const runOpenAction = () => {
    resultActions?.openResult?.(entity);
  };
  const runAnnotateAction = () => {
    void resultActions?.annotateResult?.(entity);
  };
  const runAssociatedEntitiesAction = () => {
    logic.openNotes({
      entityId: notesReferenceCacheKey,
      showNotes: resultActions?.showNotes,
      initialSidebarSection: "namedEntities",
    });
  };
  const handleNotesShortcutPointerDown = (
    event: PointerEvent<HTMLButtonElement>,
  ) => logic.handleNotesShortcutPointerDown(event, notesReferenceCacheKey);
  const handleNotesShortcutClick = (event: MouseEvent<HTMLButtonElement>) =>
    logic.handleNotesShortcutClick(event, notesReferenceCacheKey);
  const runAddToAiAction = () => {
    if (shouldDisablePdfReferenceActions) {
      return;
    }
    logic.addToAiChat({
      entityId: actionTargetContentId,
      addSearchResultToAi: resultActions?.addSearchResultToAi,
    });
  };
  const runAddToChatGptAction = () => {
    void logic.addToChatGpt({
      title: getEntityShareTitle(entity) || "Memex item",
      transferInput: getTransferInput(),
    });
  };
  const runTranscriptAction = () => {
    openYoutubeTranscript();
  };
  const runCopyAction = (event?: MouseEvent) => {
    void handleCopyAction(event);
  };
  const runCopyEmbeddedNoteLinkAction = () => {
    void onCopyEmbedLink?.();
  };
  const runPrivacyAction = () => {
    if (entity.type !== "annotation" || !canChangeAnnotationPrivacy) {
      return;
    }
    void resultActions?.setNotePrivate?.(
      actionTargetContentId,
      entity.private !== true,
    );
  };
  const runDeleteAction = () => {
    onDelete?.();
  };
  const runEditAction = () => {
    onEdit?.();
  };
  const resultCardActionMenuItemCandidates: Array<ResultCardMenuItem | null> = [
    resultActions?.openResult != null && entity.isFake !== true
      ? {
          id: "open",
          label: "Open",
          icon: ExternalLinkIcon,
          // On a note, "Edit" has this key.
          hotkeys: canEditAnnotation ? undefined : ["Enter"],
          // With the menu closed, the search handles Enter on the selected card.
          onHotkey: state.isActionMenuOpen ? runOpenAction : undefined,
          onClick: (event) => {
            event.stopPropagation();
            logic.closeActionMenu();
            runOpenAction();
          },
        }
      : null,
    state.canAddToChatGpt
      ? {
          id: "add-to-chatgpt",
          label: isAddingToChatGpt ? "Adding to ChatGPT…" : "Add to ChatGPT",
          icon: "appChatgpt",
          hotkeys: ["A"],
          onHotkey: runAddToChatGptAction,
          isDisabled: isAddingToChatGpt,
          onClick: (event) => {
            event.stopPropagation();
            logic.closeActionMenu();
            runAddToChatGptAction();
          },
        }
      : null,
    shouldUseUnsavedActionMenu
      ? {
          id: "save",
          label: "Save",
          icon: HeartIcon,
          hotkeys: getConfiguredActionHotkey("savePage"),
          onHotkey: runSaveAction,
          onClick: (event) => {
            event.stopPropagation();
            logic.closeActionMenu();
            runSaveAction();
          },
        }
      : canSaveForeignAnnotation
        ? {
            id: "save",
            label: isForeignAnnotationSaved ? "Saved" : "Save",
            icon: HeartIcon,
            iconComponent: isForeignAnnotationSaved ? (
              <HeartIcon className="shrink-0" fill="currentColor" />
            ) : undefined,
            isDisabled: isForeignAnnotationSaved,
            hotkeys: getConfiguredActionHotkey("savePage"),
            onHotkey: runSaveAction,
            onClick: (event) => {
              event.stopPropagation();
              logic.closeActionMenu();
              runSaveAction();
            },
          }
        : null,
    resultActions?.toggleSelection != null
      ? {
          id: "select",
          label: isMultiSelected ? "Selected" : "Select",
          icon: isMultiSelected ? CheckIcon : PlusIcon,
          hotkeys: ["B"],
          onClick: (event) => {
            event.stopPropagation();
            logic.closeActionMenu();
            runSelectAction();
          },
        }
      : null,
    canShowAnnotateAction
      ? {
          id: "annotate",
          label: "Annotate",
          icon: HighlighterIcon,
          // In ChatGPT, "Add to ChatGPT" has this key.
          hotkeys: state.canAddToChatGpt ? undefined : ["A"],
          onHotkey: runAnnotateAction,
          onClick: (event) => {
            event.stopPropagation();
            logic.closeActionMenu();
            runAnnotateAction();
          },
        }
      : null,
    canShowNotesAction
      ? {
          id: "notes",
          label: "Show Notes",
          iconComponent: <ResultCardNotesActionIcon {...notesAction} />,
          hotkeys: getConfiguredActionHotkey("showNotes"),
          onHotkey: runNotesAction,
          onClick: (event) => {
            event.stopPropagation();
            logic.closeActionMenu();
            runNotesAction();
          },
        }
      : null,
    canShowAssociatedEntitiesAction
      ? {
          id: "associated-entities",
          label: "Show Entities",
          icon: GlobeIcon,
          hotkeys: ["E"],
          onHotkey: runAssociatedEntitiesAction,
          onClick: (event) => {
            event.stopPropagation();
            logic.closeActionMenu();
            runAssociatedEntitiesAction();
          },
        }
      : null,
    canEditAnnotation
      ? {
          id: "edit",
          label: "Edit",
          icon: SquarePenIcon,
          hotkeys: ["Enter"],
          onHotkey: runEditAction,
          onClick: (event) => {
            event.stopPropagation();
            logic.closeActionMenu();
            runEditAction();
          },
        }
      : null,
    {
      id: "add-to-ai",
      label: "Add to AI",
      icon: BotIcon,
      hotkeys: getConfiguredActionHotkey("askAi"),
      isDisabled: shouldDisablePdfReferenceActions,
      title: shouldDisablePdfReferenceActions
        ? "Can't be added to Ask while indexing is ongoing"
        : undefined,
      onHotkey: runAddToAiAction,
      onClick: (event) => {
        event.stopPropagation();
        logic.closeActionMenu();
        runAddToAiAction();
      },
    },
    {
      id: "tag",
      label: "Tag",
      icon: HashIcon,
      hotkeys: getConfiguredActionHotkey("addTag"),
      onHotkey: logic.runTagAction,
      onClick: logic.handleTagMenuClick,
    },
    canShowYoutubeTranscriptAction
      ? {
          id: "transcript",
          label: "Transcript",
          icon: AudioLinesIcon,
          hotkeys: getConfiguredActionHotkey("showTranscript"),
          onHotkey: runTranscriptAction,
          onClick: (event) => {
            event.stopPropagation();
            logic.closeActionMenu();
            runTranscriptAction();
          },
        }
      : null,
    {
      id: "copy",
      label: "Copy",
      icon: state.hasCopyFeedback ? CheckIcon : CopyIcon,
      hotkeys: ["C"],
      secondaryAction:
        resultTemplateContentType != null
          ? {
              ariaLabel: "Edit copy template",
              icon: EllipsisIcon,
              onClick: (event) => {
                event.preventDefault();
                event.stopPropagation();
                logic.openTemplateEditor();
              },
            }
          : undefined,
      onHotkey: runCopyAction,
      onClick: (event) => {
        event.stopPropagation();
        logic.closeActionMenu();
        runCopyAction(event);
      },
    },
    entity.type === "annotation"
      ? {
          id: "share-note",
          label: "Share Note",
          icon: Share2Icon,
          onClick: (event) => {
            event.stopPropagation();
            logic.closeActionMenu();
            runCopyEmbeddedNoteLinkAction();
          },
        }
      : null,
    canChangeAnnotationPrivacy
      ? {
          id: "privacy",
          label:
            (entity as AnnotationEntity).private === true
              ? "Share with Others"
              : "Make Private",
          icon:
            (entity as AnnotationEntity).private === true
              ? UsersIcon
              : LockKeyholeIcon,
          onClick: (event) => {
            event.stopPropagation();
            logic.closeActionMenu();
            runPrivacyAction();
          },
        }
      : null,
    onDelete != null
      ? {
          id: "delete",
          label: "Delete",
          icon: Trash2Icon,
          variant: "destructive",
          hotkeys: ["Backspace"],
          onHotkey: runDeleteAction,
          onClick: (event) => {
            event.stopPropagation();
            logic.closeActionMenu();
            runDeleteAction();
          },
        }
      : null,
  ];
  const resultCardActionMenuItems = resultCardActionMenuItemCandidates.filter(
    (item): item is ResultCardMenuItem => item != null,
  );
  const resultCardListMenuItems: ListMenuItem[] = resultCardActionMenuItems.map(
    (item) => ({
      id: item.id,
      label: item.label,
      icon: item.icon,
      iconComponent: item.iconComponent,
      role: "menuitem",
      disabled: item.isDisabled,
      title: item.title,
      variant: item.variant,
      hotkeys: item.hotkeys,
      secondaryAction: item.secondaryAction,
      onClick: item.onClick,
    }),
  );
  return {
    handleNotesShortcutPointerDown,
    handleNotesShortcutClick,
    resultCardActionMenuItems,
    resultCardListMenuItems,
  };
};

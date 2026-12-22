import { DashboardSearchDraftInputLogic } from "./dashboard-search-draft-input-logic";
import type { SearchLogicState } from "./search-logic-types";
import { SearchComposerInputLogic } from "./search-composer-input-logic";
import { NOOP } from "./search-container-constants";
import { SearchModeToggle } from "./search-mode-toggle";
import { useLogic } from "@/features/core/logic/use-logic";
import { Card as SharedCard } from "@/features/core/ui/coss/card";
import { Input } from "@/features/core/ui/coss/input";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type { MemexEditorRef } from "@/features/editor/types";
import { MemexEditor } from "@/ui-scripts/ui-capabilities";
import { extractTextFromTiptapJSON } from "@app/common/features/annotations/util/extract-text-from-tiptap";
import type { JSONContent } from "@tiptap/react";
import {
  forwardRef,
  type FocusEventHandler,
  type KeyboardEventHandler,
  type MouseEventHandler,
  type RefObject,
  type SyntheticEvent,
} from "react";

const normalizeSearchComposerText = (value: string): string =>
  value.replace(/\r?\n+/g, " ");
export const stopSearchInputReactPropagation = (
  event: SyntheticEvent<HTMLElement>,
) => {
  event.stopPropagation();
  event.nativeEvent.stopImmediatePropagation();
};
const createSearchComposerContent = (value: string): JSONContent => {
  const text = normalizeSearchComposerText(value);
  if (text.length === 0) {
    return {
      type: "doc",
      content: [
        {
          type: "paragraph",
        },
      ],
    };
  }
  return {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text,
          },
        ],
      },
    ],
  };
};
export const SearchComposerInput = ({
  draftQuery,
  searchMode,
  useSearchComposerEditor,
  isSharedQueryLocked,
  editorId,
  placeholder,
  isMobileDashboardPreview,
  searchComposerEditorRef,
  inputRef,
  onDraftQueryChange,
  onSearchModeChange,
  onFocus,
  onSubmit,
  onCancel,
  onKeyDown,
}: {
  draftQuery: string;
  searchMode: SearchLogicState["searchMode"];
  useSearchComposerEditor: boolean;
  isSharedQueryLocked: boolean;
  editorId: string;
  placeholder: string;
  isMobileDashboardPreview?: boolean;
  searchComposerEditorRef: RefObject<MemexEditorRef | null>;
  inputRef: RefObject<HTMLInputElement | null>;
  onDraftQueryChange: (query: string) => void;
  onSearchModeChange: (mode: SearchLogicState["searchMode"]) => void;
  onFocus: () => void;
  onSubmit: () => void;
  onCancel?: () => void;
  onKeyDown: (event: KeyboardEvent) => void | boolean | Promise<boolean>;
}) => {
  const { logic } = useLogic({
    LogicClass: SearchComposerInputLogic,
    deps: {},
    inputs: { onKeyDown },
  });
  if (useSearchComposerEditor) {
    return (
      <div
        role="presentation"
        onMouseDown={onFocus}
        className={cn(
          "flex-1",
          "min-w-0",
          "flex",
          "items-center",
          "*:w-full",
          undefined,
        )}
      >
        {isSharedQueryLocked ? (
          <SharedCard
            className={cn(
              "w-full",
              "min-h-13",
              "justify-center",
              "",
              undefined,
            )}
          >
            {draftQuery || "Shared search"}
          </SharedCard>
        ) : (
          <MemexEditor
            ref={searchComposerEditorRef}
            editorId={editorId}
            content={createSearchComposerContent(draftQuery)}
            editorState="search"
            editable={!isSharedQueryLocked}
            placeholder={placeholder}
            keepOtherFocus
            onFocus={onFocus}
            onKeyDown={logic.handleKeyDown}
            onConfirm={onSubmit}
            onCancel={onCancel ?? NOOP}
            onContentChanged={(content) => {
              onDraftQueryChange(
                normalizeSearchComposerText(
                  extractTextFromTiptapJSON({
                    content,
                  }),
                ),
              );
            }}
          />
        )}
      </div>
    );
  }
  return (
    <>
      <Input
        value={draftQuery}
        disabled={isSharedQueryLocked}
        onFocus={onFocus}
        onChange={(event) => onDraftQueryChange(event.target.value)}
        onKeyDown={(event) => {
          void logic.handleKeyDown(event.nativeEvent);
          stopSearchInputReactPropagation(event);
        }}
        onKeyUp={(event) => {
          stopSearchInputReactPropagation(event);
        }}
        onKeyPress={stopSearchInputReactPropagation}
        placeholder={placeholder}
        className={cn("flex-1", "min-w-12", "min-h-12", "", "", undefined)}
        ref={inputRef}
        aria-label={"Search"}
        onMouseDown={onFocus}
        onInput={stopSearchInputReactPropagation}
        onBeforeInput={stopSearchInputReactPropagation}
      />
      <SearchModeToggle
        mode={searchMode}
        disabled={isSharedQueryLocked}
        onModeChange={onSearchModeChange}
      />
    </>
  );
};
export const DashboardSearchDraftInput = forwardRef<
  HTMLInputElement,
  {
    value: string;
    placeholder: string;
    disabled: boolean;
    readOnly: boolean;
    unstyled?: boolean;
    onMouseDown: MouseEventHandler<HTMLInputElement>;
    onFocus: FocusEventHandler<HTMLInputElement>;
    onClick?: MouseEventHandler<HTMLInputElement>;
    onKeyDown: KeyboardEventHandler<HTMLInputElement>;
    onDraftQueryChange: () => void;
    onDraftQueryCommit: (draftQuery: string) => void;
  }
>(function DashboardSearchDraftInput(
  {
    value,
    onDraftQueryChange,
    onDraftQueryCommit,
    onKeyDown,
    onMouseDown,
    onClick,
    ...props
  },
  ref,
) {
  const logicInputs3: ConstructorParameters<
    typeof DashboardSearchDraftInputLogic
  >[0]["initialInputs"] = {
    value,
  };
  const { logic, state } = useLogic({
    LogicClass: DashboardSearchDraftInputLogic,
    deps: {},
    inputs: logicInputs3,
  });
  return (
    <Input
      disabled={props.disabled}
      readOnly={props.readOnly}
      unstyled={props.unstyled}
      placeholder={props.placeholder}
      onFocus={props.onFocus}
      value={state.draftQuery}
      onChange={(event) =>
        ((value) => {
          logic.setDraftQuery(value);
          onDraftQueryChange();
        })(event.target.value)
      }
      onBlur={(event) => {
        onDraftQueryCommit((event.currentTarget as HTMLInputElement).value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          onDraftQueryCommit(event.currentTarget.value);
        }
        onKeyDown(event);
      }}
      onKeyUp={stopSearchInputReactPropagation}
      onKeyPress={stopSearchInputReactPropagation}
      className="min-w-0 flex-1"
      ref={ref}
      aria-label={"Search"}
      onMouseDown={onMouseDown}
      onClick={onClick}
      onInput={stopSearchInputReactPropagation}
      onBeforeInput={stopSearchInputReactPropagation}
    />
  );
});

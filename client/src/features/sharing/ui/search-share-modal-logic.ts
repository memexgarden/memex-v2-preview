import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { SharedSearchLinkListItem } from "@app/common/features/sharing/types";
import { KeyedSavesPlugin } from "@/features/core/logic/keyed-saves-plugin";
import type { SearchShareModalProps } from "../types";

export interface SearchShareModalLogicState {
  editingTitleLinkId: string | null;
  editingDescriptionLinkId: string | null;
  titleDraft: string;
  descriptionDraft: string;
}

type LinkText = { title?: string; description?: string };

export type SearchShareModalLogicDeps = Record<never, never>;
export type SearchShareModalLogicProps = Pick<
  SearchShareModalProps,
  "onUpdateExistingLink"
>;

export class SearchShareModalLogic extends Logic<
  SearchShareModalLogicDeps & {
    initialInputs: SearchShareModalLogicProps;
  },
  SearchShareModalLogicState,
  never,
  { saves: KeyedSavesPlugin }
> {
  /** The last text of each link that this window saved. */
  private readonly savedTexts = new Map<string, LinkText>();

  constructor(
    deps: SearchShareModalLogicDeps & {
      initialInputs: SearchShareModalLogicProps;
    },
  ) {
    super({
      deps,
      initialState: {
        editingTitleLinkId: null,
        editingDescriptionLinkId: null,
        titleDraft: "",
        descriptionDraft: "",
      },
      plugins: { saves: () => new KeyedSavesPlugin() },
    });
  }

  startEditingTitle = (link: SharedSearchLinkListItem): void => {
    this.setState({
      editingTitleLinkId: link.sharedResourceId,
      titleDraft: link.title ?? "",
    });
  };

  cancelEditingTitle = (): void => {
    this.setState({ editingTitleLinkId: null, titleDraft: "" });
  };

  setTitleDraft = (titleDraft: string): void => {
    this.setState({ titleDraft });
  };

  startEditingDescription = (link: SharedSearchLinkListItem): void => {
    this.setState({
      editingDescriptionLinkId: link.sharedResourceId,
      descriptionDraft: link.description ?? "",
    });
  };

  cancelEditingDescription = (): void => {
    this.setState({
      editingDescriptionLinkId: null,
      descriptionDraft: "",
    });
  };

  setDescriptionDraft = (descriptionDraft: string): void => {
    this.setState({ descriptionDraft });
  };

  saveTitle = (link: SharedSearchLinkListItem): Promise<boolean> => {
    const title = this.state.titleDraft;
    return this.saveText({
      link,
      change: { title },
      onSaved: () => {
        const { editingTitleLinkId, titleDraft } = this.state;
        if (
          editingTitleLinkId === link.sharedResourceId &&
          titleDraft === title
        ) {
          this.cancelEditingTitle();
        }
      },
    });
  };

  saveDescription = (link: SharedSearchLinkListItem): Promise<boolean> => {
    const description = this.state.descriptionDraft;
    return this.saveText({
      link,
      change: { description },
      onSaved: () => {
        const { editingDescriptionLinkId, descriptionDraft } = this.state;
        if (
          editingDescriptionLinkId === link.sharedResourceId &&
          descriptionDraft === description
        ) {
          this.cancelEditingDescription();
        }
      },
    });
  };

  /**
   * The server always replaces the title and the description. So a save that
   * waited must send the text that the save before it stored, because `link`
   * still has the older text.
   */
  private saveText(options: {
    link: SharedSearchLinkListItem;
    change: LinkText;
    onSaved: () => void;
  }): Promise<boolean> {
    const { link, change, onSaved } = options;
    const { saves } = this.plugins;
    const id = link.sharedResourceId;
    const signal = this.signal;
    if (!saves.state.pendingByKey[id]) this.savedTexts.delete(id);
    return saves.save(id, () => {
      const text = {
        title: link.title,
        description: link.description,
        ...this.savedTexts.get(id),
        ...change,
      };
      const isShownInline = () => !signal.aborted;
      return this.currentInputs
        .onUpdateExistingLink({ link, ...text, isShownInline })
        .pipe(
          Effect.map(() => {
            this.savedTexts.set(id, text);
            onSaved();
          }),
        );
    });
  }

  handleTitleKeyDown = (
    event: { key: string; preventDefault(): void },
    link: SharedSearchLinkListItem,
  ): void => {
    if (event.key === "Enter") {
      event.preventDefault();
      void this.saveTitle(link);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      this.cancelEditingTitle();
    }
  };

  handleDescriptionKeyDown = (
    event: { key: string; preventDefault(): void },
    link: SharedSearchLinkListItem,
  ): void => {
    if (event.key === "Enter") {
      event.preventDefault();
      void this.saveDescription(link);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      this.cancelEditingDescription();
    }
  };
}

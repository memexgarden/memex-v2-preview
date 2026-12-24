import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { SharedSearchLinkListItem } from "@app/common/features/sharing/types";
import { KeyedSavesPlugin } from "@/features/core/logic/keyed-saves-plugin";

interface SearchShareModalLogicDependencies {
  onUpdateExistingLink: (params: {
    link: SharedSearchLinkListItem;
    title?: string;
    description?: string;
  }) => Promise<void> | void;
}

export interface SearchShareModalLogicState {
  editingTitleLinkId: string | null;
  editingDescriptionLinkId: string | null;
  titleDraft: string;
  descriptionDraft: string;
  savingTitleLinkId: string | null;
  savingDescriptionLinkId: string | null;
}

type LinkText = { title?: string; description?: string };

export type SearchShareModalLogicDeps = Record<never, never>;
export type SearchShareModalLogicProps = SearchShareModalLogicDependencies;

export class SearchShareModalLogic extends Logic<
  SearchShareModalLogicDeps & {
    initialInputs: SearchShareModalLogicProps;
  },
  SearchShareModalLogicState,
  never,
  { saves: KeyedSavesPlugin }
> {
  /** The newest text of each link that has open saves. */
  private readonly openTexts = new Map<
    string,
    { text: LinkText; saves: number }
  >();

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
        savingTitleLinkId: null,
        savingDescriptionLinkId: null,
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

  saveTitle = (link: SharedSearchLinkListItem): Promise<void> => {
    const id = link.sharedResourceId;
    const title = this.state.titleDraft;
    this.setState({ savingTitleLinkId: id });
    return this.saveText({
      link,
      change: { title },
      onSaved: () => {
        const { editingTitleLinkId, titleDraft } = this.state;
        if (editingTitleLinkId === id && titleDraft === title) {
          this.cancelEditingTitle();
        }
      },
      onEnd: () => {
        if (this.state.savingTitleLinkId === id) {
          this.setState({ savingTitleLinkId: null });
        }
      },
    });
  };

  saveDescription = (link: SharedSearchLinkListItem): Promise<void> => {
    const id = link.sharedResourceId;
    const description = this.state.descriptionDraft;
    this.setState({ savingDescriptionLinkId: id });
    return this.saveText({
      link,
      change: { description },
      onSaved: () => {
        const { editingDescriptionLinkId, descriptionDraft } = this.state;
        if (
          editingDescriptionLinkId === id &&
          descriptionDraft === description
        ) {
          this.cancelEditingDescription();
        }
      },
      onEnd: () => {
        if (this.state.savingDescriptionLinkId === id) {
          this.setState({ savingDescriptionLinkId: null });
        }
      },
    });
  };

  /**
   * The server always replaces the title and the description. So the saves of
   * a link run one after the other, and each one sends the text that the last
   * one saved. The plugin skips the saves that wait for a failed one, but a
   * failed title must not drop the description. So the caller gets the failure.
   */
  private async saveText(options: {
    link: SharedSearchLinkListItem;
    change: LinkText;
    onSaved: () => void;
    onEnd: () => void;
  }): Promise<void> {
    const { link, change, onSaved, onEnd } = options;
    const id = link.sharedResourceId;
    const open = this.openTexts.get(id) ?? {
      text: { title: link.title, description: link.description },
      saves: 0,
    };
    open.saves += 1;
    this.openTexts.set(id, open);
    let failure: { error: unknown } | undefined;
    await this.plugins.saves.save(id, () => {
      const text = { ...open.text, ...change };
      return Effect.tryPromise({
        try: async () =>
          this.currentInputs.onUpdateExistingLink({ link, ...text }),
        catch: (error) => error,
      }).pipe(
        Effect.match({
          onSuccess: () => {
            open.text = text;
            onSaved();
          },
          onFailure: (error) => {
            failure = { error };
          },
        }),
        Effect.ensuring(
          Effect.sync(() => {
            open.saves -= 1;
            if (open.saves === 0) this.openTexts.delete(id);
            onEnd();
          }),
        ),
      );
    });
    if (failure) throw failure.error;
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

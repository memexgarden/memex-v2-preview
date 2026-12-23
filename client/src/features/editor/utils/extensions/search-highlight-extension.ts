import { Extension } from "@tiptap/core";
import { Plugin } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { getSearchHighlightPattern } from "@/features/core/utils/search-highlight-pattern";

interface SearchHighlightOptions {
  query: string;
  highlightClass: string;
  literal: boolean;
}

export const SearchHighlightExtension =
  Extension.create<SearchHighlightOptions>({
    name: "searchHighlight",

    addOptions() {
      return {
        query: "",
        highlightClass: "search-highlight",
        literal: false,
      };
    },

    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            decorations: (state) => {
              const regex = getSearchHighlightPattern({
                query: this.options.query,
                literal: this.options.literal,
              });
              if (regex == null) return null;

              const { doc } = state;
              const decorations: Decoration[] = [];

              doc.descendants((node, pos) => {
                if (node.isText) {
                  const text = node.text ?? "";
                  let match: RegExpExecArray | null;

                  while ((match = regex.exec(text)) !== null) {
                    const index = match.index;
                    const len = match[0].length;

                    if (len > 0) {
                      decorations.push(
                        Decoration.inline(pos + index, pos + index + len, {
                          class: this.options.highlightClass,
                          ...(this.options.literal
                            ? {
                                "data-chat-search-match": "",
                              }
                            : {}),
                        }),
                      );
                    }
                  }
                }
              });

              return DecorationSet.create(doc, decorations);
            },
          },
        }),
      ];
    },
  });

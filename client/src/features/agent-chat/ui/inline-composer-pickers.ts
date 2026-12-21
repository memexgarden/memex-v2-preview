import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";

type InlineReferenceSearchComponentModule = {
  default: (typeof import("@/features/search/ui/search-container"))["SearchComponent"];
};

type InlineTagPickerComponentModule = {
  default: (typeof import("@/features/tag-picker/ui"))["TagPicker"];
};

let inlineReferenceSearchComponentPromise: Promise<InlineReferenceSearchComponentModule> | null =
  null;
let inlineTagPickerComponentPromise: Promise<InlineTagPickerComponentModule> | null =
  null;

export const loadInlineReferenceSearchComponent =
  (): Promise<InlineReferenceSearchComponentModule> => {
    inlineReferenceSearchComponentPromise ??=
      import("@/features/search/ui/search-container").then((module) => ({
        default: module.SearchComponent,
      }));

    return inlineReferenceSearchComponentPromise;
  };

export const loadInlineTagPickerComponent =
  (): Promise<InlineTagPickerComponentModule> => {
    inlineTagPickerComponentPromise ??= import("@/features/tag-picker/ui").then(
      (module) => ({
        default: module.TagPicker,
      }),
    );

    return inlineTagPickerComponentPromise;
  };

export const InlineReferenceSearchComponent = lazySurface(
  async () => (await loadInlineReferenceSearchComponent()).default,
);
export const InlineTagPickerComponent = lazySurface(
  async () => (await loadInlineTagPickerComponent()).default,
);

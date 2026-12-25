import { useEffect, useRef } from "react";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
} from "@/features/core/ui/coss/empty";
import { Badge } from "@/features/core/ui/coss/badge";
import { Card, CardPanel } from "@/features/core/ui/coss/card";
import type {
  KindleClippingEntry,
  KindleClippingsBookExport,
} from "@app/common/features/kindle-clippings/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { UniversalResultCard } from "@/features/core/live/ui/ui-capabilities";
import type { KindleClippingsToolLandingLogicState } from "@/features/kindle-clippings/ui/kindle-clippings-tool-landing-types";
import { KindleResultsToolbar } from "@/features/kindle-clippings/ui/kindle-results-toolbar";

const EMPTY_TAGS = {};

function getKindleBookCardEntity({
  book,
  bookEntities,
}: {
  book: KindleClippingsBookExport;
  bookEntities: KindleClippingsToolLandingLogicState["bookEntities"];
}): ContentEntity | null {
  const entity = bookEntities[book.clientBookKey];
  if (entity == null) {
    return null;
  }
  const coverUrl = book.cover_url?.trim();
  if (coverUrl && entity.cover_url !== coverUrl) {
    return {
      ...entity,
      cover_url: coverUrl,
    };
  }
  return entity;
}

function KindleBookCard({
  entity,
  isSelected,
  onClick,
}: {
  entity: ContentEntity;
  isSelected: boolean;
  onClick: () => void;
}) {
  // The public tool page has no app, so the card gets no global Logic.
  const { services, bgModules } = useUIContext();
  return (
    <UniversalResultCard
      entity={entity}
      tagEntitiesById={EMPTY_TAGS}
      viewMode="grid"
      disableActions
      suppressActionControls
      disableClickToExpand
      hideMetadataFooter
      isSelected={isSelected}
      onClick={onClick}
      bookTitleSectionVisibility="always"
      bookCoverImageSourceMode="resolved"
      selectOnlyInteractions
      useExplicitDataOnly
      services={services}
      bgModules={bgModules}
    />
  );
}

function KindleClippingCard({ clipping }: { clipping: KindleClippingEntry }) {
  const isNote = clipping.type.toLowerCase() === "note";
  return (
    <Card>
      <CardPanel>
        <blockquote className="border-s-2 ps-3 whitespace-pre-wrap wrap-anywhere">
          {clipping.content?.trim() || clipping.rawMetadata}
        </blockquote>
        {isNote || clipping.addedOn ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {isNote ? <Badge variant="secondary">Your note</Badge> : null}
            {clipping.addedOn
              ? new Date(clipping.addedOn.replace(" ", "T")).toLocaleString(
                  undefined,
                  { dateStyle: "medium", timeStyle: "short" },
                )
              : null}
          </div>
        ) : null}
      </CardPanel>
    </Card>
  );
}

export function KindleResultsViewer({
  visibleBooks,
  query,
  bookEntities,
  selectedBook,
  selectedBookKey,
  visibleClippings,
  disabled,
  saveButtonLabel = "Save with Memex",
  hideExportActions = false,
  hideNewAction = false,
  onExportCsvClick,
  onExportJsonClick,
  onNewClick,
  onSaveAndSearchClick,
  onQueryChange,
  onSelectedBookKeyChange,
}: {
  visibleBooks: KindleClippingsBookExport[];
  query: string;
  bookEntities: KindleClippingsToolLandingLogicState["bookEntities"];
  selectedBook: KindleClippingsBookExport | null;
  selectedBookKey: string | null;
  visibleClippings: KindleClippingEntry[];
  disabled?: boolean;
  saveButtonLabel?: string;
  hideExportActions?: boolean;
  hideNewAction?: boolean;
  onExportCsvClick: () => void;
  onExportJsonClick: () => void;
  onNewClick: () => void;
  onSaveAndSearchClick: () => void;
  onQueryChange: (query: string) => void;
  onSelectedBookKeyChange: (bookKey: string) => void;
}) {
  const clippingPaneRef = useRef<HTMLDivElement | null>(null);
  const selectedBookClientKey = selectedBook?.clientBookKey;
  const selectedBookAuthors = selectedBook?.authors?.join(", ") ?? "";
  // Effect: scrolls the clipping pane DOM node back to the top when another
  // book is selected.
  useEffect(() => {
    if (selectedBookClientKey == null) {
      return;
    }
    clippingPaneRef.current?.scrollTo({
      top: 0,
    });
  }, [selectedBookClientKey]);
  return (
    <div className="flex flex-col gap-4 border-t pt-4">
      <KindleResultsToolbar
        query={query}
        disabled={disabled}
        saveButtonLabel={saveButtonLabel}
        hideExportActions={hideExportActions}
        hideNewAction={hideNewAction}
        onExportCsvClick={onExportCsvClick}
        onExportJsonClick={onExportJsonClick}
        onNewClick={onNewClick}
        onQueryChange={onQueryChange}
        onSaveAndSearchClick={onSaveAndSearchClick}
      />

      <Card className="min-h-155 md:max-h-190 md:flex-row md:overflow-hidden">
        <div
          aria-label={"Parsed Kindle books"}
          className="max-h-90 shrink-0 overflow-y-auto border-b md:max-h-none md:w-3/10 md:min-w-55 md:border-e md:border-b-0"
        >
          <div className="flex flex-col gap-3 p-3">
            {visibleBooks.map((book) => {
              const entity = getKindleBookCardEntity({
                book,
                bookEntities,
              });
              if (entity == null) {
                return null;
              }
              return (
                <KindleBookCard
                  key={book.clientBookKey}
                  entity={entity}
                  isSelected={book.clientBookKey === selectedBookKey}
                  onClick={() => onSelectedBookKeyChange(book.clientBookKey)}
                />
              );
            })}
            {visibleBooks.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyDescription>
                    No books or highlights match this search.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : null}
          </div>
        </div>

        <div
          aria-label={"Selected book clippings"}
          ref={clippingPaneRef}
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3 md:overflow-y-auto"
        >
          {selectedBook ? (
            <div className="flex shrink-0 flex-col gap-2 border-b pb-3">
              <h3 className="font-heading text-lg font-semibold wrap-anywhere text-foreground">
                {selectedBook.title}
              </h3>
              {selectedBookAuthors ? (
                <div className="text-sm font-medium wrap-anywhere text-muted-foreground">
                  {selectedBookAuthors}
                </div>
              ) : null}
              {selectedBook.description ? (
                <p className="text-sm wrap-anywhere text-muted-foreground">
                  {selectedBook.description}
                </p>
              ) : null}
            </div>
          ) : null}
          <div className="flex flex-col gap-3">
            {visibleClippings.map((clipping) => (
              <KindleClippingCard key={clipping.id} clipping={clipping} />
            ))}
            {visibleClippings.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyDescription>
                    No clippings match this search.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : null}
          </div>
        </div>
      </Card>
    </div>
  );
}

import { Capabilities } from "./capabilities";
import type { ComponentType } from "react";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { Button } from "@/features/core/ui/coss/button";
import { SourceIcon } from "@/features/core/ui/components/source-icon";
import { useLogic } from "@/features/core/logic/use-logic";
import { exampleGroups, getExampleEntities } from "./example-entities";
import { CaptureCarouselLogic } from "./capture-carousel-logic";

type ResultCardComponent = ComponentType<{
  entity: ContentEntity;
  hideMetadataFooter: boolean;
  viewMode: "grid";
  disableActions: boolean;
  suppressActionControls: boolean;
  disableClickToExpand: boolean;
  selectOnlyInteractions: boolean;
  annotationHydrationState: "success";
  collapsedTextLines: number;
}>;

export function LibraryExamples({
  layout,
  ResultCard,
}: {
  layout: "capture" | "agents";
  /** The result card of the library, which the dashboard route supplies. */
  ResultCard: ResultCardComponent;
}) {
  return layout === "capture" ? (
    <CapturedItems ResultCard={ResultCard} />
  ) : (
    <Capabilities />
  );
}

function CapturedItems({ ResultCard }: { ResultCard: ResultCardComponent }) {
  const { logic, state } = useLogic({
    LogicClass: CaptureCarouselLogic,
    deps: {},
  });
  const { viewport, track } = logic;
  return (
    <div className="flex flex-col gap-8">
      <div
        className="mx-auto flex max-w-5xl flex-wrap justify-center gap-3 p-1 sm:gap-4"
        role="group"
        aria-label="Show a saved example"
      >
        {exampleGroups.map(({ label, icon }) => (
          <Button
            key={label}
            size="lg"
            variant={state.selected === label ? "default" : "outline"}
            onClick={() => logic.show(label)}
            aria-pressed={state.selected === label}
          >
            <SourceIcon
              icon={icon}
              originalImage={icon !== "xLogo"}
              size={18}
            />
            {label}
          </Button>
        ))}
      </div>
      <div
        ref={viewport}
        className="min-h-96 touch-pan-y touch-pinch-zoom cursor-grab select-none overflow-hidden mask-x-from-90% mask-x-to-100% active:cursor-grabbing"
        onPointerEnter={logic.enter}
        onPointerLeave={logic.leave}
        onPointerDown={logic.grab}
        onPointerMove={logic.move}
        onPointerUp={logic.release}
        onPointerCancel={logic.release}
        onLostPointerCapture={logic.release}
      >
        <div ref={track} className="relative flex w-max items-start pt-2">
          <CardTrack ResultCard={ResultCard} />
        </div>
      </div>
    </div>
  );
}

function CardTrack({ ResultCard }: { ResultCard: ResultCardComponent }) {
  const { globalLogic } = useUIContext();
  const state = useLogicState(globalLogic);
  const { cards, tail } = getExampleEntities(state.contentEntities);
  return (
    <>
      {[cards, tail].map((group, i) => (
        <div
          key={i}
          aria-hidden={i === 1}
          className="flex items-start gap-4 pr-4"
        >
          {group.map(({ entity, showTags, label }) => (
            <div
              className="w-72 sm:w-80"
              key={label + entity.id}
              data-example={label}
            >
              {entity && (
                <LibraryCard
                  ResultCard={ResultCard}
                  entity={entity}
                  showTags={showTags}
                />
              )}
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

function LibraryCard({
  ResultCard,
  entity,
  showTags,
}: {
  ResultCard: ResultCardComponent;
  entity: ContentEntity;
  showTags: boolean;
}) {
  return (
    // The example cards have no save date, so their title rows need no trailing space.
    <div
      inert
      className="**:has-data-result-card-mobile-action-target:mr-0 **:data-node-view-wrapper:**:data-editor-id:mb-3"
    >
      <ResultCard
        entity={entity}
        hideMetadataFooter={!showTags}
        viewMode="grid"
        disableActions
        suppressActionControls
        disableClickToExpand
        selectOnlyInteractions
        annotationHydrationState="success"
        collapsedTextLines={4}
      />
    </div>
  );
}

import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "../../core/ui/coss/card.js";
import { SortableList } from "../../core/ui/registry/sortable/sortable-list.js";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import type { ComponentLibraryLogic } from "./component-library-logic.js";

export function StandardPartExamples({
  logic,
}: {
  logic: ComponentLibraryLogic;
}) {
  const state = useLogicState(logic);
  return (
    <>
      <section aria-label="Sortable list">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Sortable list</h2>
            </CardTitle>
            <CardDescription>
              Drag a handle, or focus it and press Space. Use the arrow keys to
              move the item, then press Space to drop it.
            </CardDescription>
          </CardHeader>
          <CardPanel>
            <SortableList
              items={state.sortableItems}
              getId={(item) => item.toLowerCase()}
              getLabel={(item) => item}
              renderItem={(item) => item}
              onReorder={(items) => logic.reorderItems(items)}
              label="Publishing steps"
            />
          </CardPanel>
        </Card>
      </section>
    </>
  );
}

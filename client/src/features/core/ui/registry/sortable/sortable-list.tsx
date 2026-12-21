import { useId } from "react";
import type { ReactNode } from "react";
import {
  DndContext,
  DragOverlay,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  useDndContext,
} from "@dnd-kit/core";
import type { Announcements, UniqueIdentifier } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";
import { Button } from "../../coss/button.js";
import { cn } from "../../coss/lib/utils.js";

export interface SortableListProps<Item> {
  items: Item[];
  getId: (item: Item) => UniqueIdentifier;
  getLabel: (item: Item) => string;
  renderItem: (item: Item) => ReactNode;
  onReorder: (items: Item[]) => void;
  label?: string;
}

export function SortableList<Item>({
  items,
  getId,
  getLabel,
  renderItem,
  onReorder,
  label = "Sortable list",
}: SortableListProps<Item>) {
  const contextId = useId();
  const ids = items.map(getId);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const position = (id: UniqueIdentifier) => ids.indexOf(id) + 1;
  const itemLabel = (id: UniqueIdentifier) => {
    const item = items.find((candidate) => getId(candidate) === id);
    return item === undefined ? "Item" : getLabel(item);
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      `Picked up ${itemLabel(active.id)}, position ${position(active.id)} of ${ids.length}.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${itemLabel(active.id)} moved to position ${position(over.id)} of ${ids.length}.`
        : `${itemLabel(active.id)} is outside the list.`,
    onDragEnd: ({ active, over }) =>
      over
        ? `Dropped ${itemLabel(active.id)} at position ${position(over.id)} of ${ids.length}.`
        : `Dropped ${itemLabel(active.id)}. The order did not change.`,
    onDragCancel: ({ active }) =>
      `Cancelled moving ${itemLabel(active.id)}. The order did not change.`,
  };

  return (
    <DndContext
      id={contextId}
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis]}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable:
            "To pick up an item, press Space. Use the up and down arrow keys to move it. Press Space to drop it, or Escape to cancel.",
        },
      }}
      // oxlint-disable-next-line stack/render-handler-logic -- A presentational part has no Logic. The handler only turns a drop into the new order.
      onDragEnd={({ active, over }) => {
        if (!over || active.id === over.id) {
          return;
        }
        const from = ids.indexOf(active.id);
        const to = ids.indexOf(over.id);
        if (from !== -1 && to !== -1) {
          onReorder(arrayMove(items, from, to));
        }
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ul aria-label={label} className="flex flex-col gap-2">
          {items.map((item) => (
            <SortableListItem
              key={getId(item)}
              id={getId(item)}
              label={getLabel(item)}
            >
              {renderItem(item)}
            </SortableListItem>
          ))}
        </ul>
      </SortableContext>
      <SortableListOverlay
        items={items}
        getId={getId}
        renderItem={renderItem}
      />
    </DndContext>
  );
}

function SortableListOverlay<Item>({
  items,
  getId,
  renderItem,
}: Pick<SortableListProps<Item>, "items" | "getId" | "renderItem">) {
  const { active } = useDndContext();
  const activeItem = items.find((item) => getId(item) === active?.id);
  return (
    <DragOverlay dropAnimation={null}>
      {activeItem !== undefined && (
        <div
          aria-hidden="true"
          className="flex items-center gap-2 rounded-lg border bg-popover p-2 text-popover-foreground text-sm shadow-md ring-1 ring-border"
        >
          <Button
            variant="ghost"
            size="icon"
            tabIndex={-1}
            className="text-muted-foreground"
          >
            <GripVertical aria-hidden="true" />
          </Button>
          <div className="min-w-0 flex-1">{renderItem(activeItem)}</div>
        </div>
      )}
    </DragOverlay>
  );
}

function SortableListItem({
  id,
  label,
  children,
}: {
  id: UniqueIdentifier;
  label: string;
  children: ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "relative flex items-center gap-2 rounded-lg border bg-card p-2 text-sm",
        isDragging && "opacity-40",
      )}
    >
      <Button
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        variant="ghost"
        size="icon"
        className="touch-none text-muted-foreground"
        aria-label={`Move ${label}`}
      >
        <GripVertical aria-hidden="true" />
      </Button>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

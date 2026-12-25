import { onTestFinished } from "vitest";
import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { ErrorBoxLogic } from "./error-box-logic";

/** The real error box on the events of a test. Returns the messages it shows. */
export async function openErrorBox(
  events: EventEmitter<ExtUIEvent>,
): Promise<() => string[]> {
  const logic = new ErrorBoxLogic({
    events,
    // Only the help desk needs the rest.
    initialInputs: {},
  } as unknown as ConstructorParameters<typeof ErrorBoxLogic>[0]);
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  return () => logic.state.errors.map(({ message }) => message);
}

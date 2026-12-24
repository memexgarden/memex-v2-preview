import { expect, it } from "vitest";
import type { TranscriptSegment } from "@app/common/features/transcript-display/types";
import { TranscriptDisplayLogic } from "./transcript-display-logic";

const segment = { text: "Spoken words", offset: 0 } as TranscriptSegment;

async function setup() {
  const added: TranscriptSegment[][] = [];
  const reply = Promise.withResolvers<void>();
  const logic = new TranscriptDisplayLogic({
    initialInputs: {
      transcript: [segment],
      onAddSegmentsAsReference: (segments: TranscriptSegment[]) => {
        added.push(segments);
        return reply.promise;
      },
    } as never,
  });
  await logic.initialize();
  return { logic, added, reply };
}

it("adds a reference one time for two clicks", async () => {
  const { logic, added, reply } = await setup();
  const clicks = [
    logic.addSegmentsAsReference(segment),
    logic.addSegmentsAsReference(segment),
  ];
  reply.resolve();
  await Promise.all(clicks);

  expect(added).toEqual([[segment]]);
  await logic.cleanup();
});

it("gives a failed reference to the caller", async () => {
  const { logic, reply } = await setup();
  const click = logic.addSegmentsAsReference(segment);
  reply.reject(new Error("Not added"));

  await expect(click).rejects.toThrow("Not added");
  expect(logic.state.addReferenceState).toBe("error");
  await logic.cleanup();
});

it("gives a reference that fails after the transcript closed to the caller", async () => {
  const { logic, reply } = await setup();
  const click = logic.addSegmentsAsReference(segment);
  const closed = logic.cleanup();
  reply.reject(new Error("Not added"));

  await expect(click).rejects.toThrow("Not added");
  await closed;
});

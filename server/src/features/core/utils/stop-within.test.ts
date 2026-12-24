import { Deferred, type Duration, Effect, Fiber } from "effect";
import { expect, it, vi } from "vitest";
import { onStop, stopWithin } from "./stop-within";

/** Work whose payment is running when the stop comes. */
function startPayment(limit: Duration.Input) {
  const onLimit = vi.fn();
  const finish = Deferred.makeUnsafe<void>();
  const started = Deferred.makeUnsafe<void>();
  const steps: string[] = [];
  const work = Effect.gen(function* () {
    yield* Deferred.succeed(started, undefined);
    yield* Deferred.await(finish);
    steps.push("paid");
    yield* Effect.interruptible(Effect.sync(() => steps.push("next")));
  }).pipe(Effect.uninterruptible);
  const fiber = Effect.runFork(stopWithin(work, { limit, onLimit }));
  return { finish, started, steps, fiber, onLimit };
}

it("finishes a payment before the stop is over and starts nothing after it", async () => {
  const payment = startPayment("1 seconds");
  await Effect.runPromise(Deferred.await(payment.started));

  const stop = Effect.runPromise(Fiber.interrupt(payment.fiber));
  await Effect.runPromise(Deferred.succeed(payment.finish, undefined));
  await stop;

  expect(payment.steps).toEqual(["paid"]);
  expect(payment.onLimit).not.toHaveBeenCalled();
});

it("ends the stop at its limit when a payment hangs", async () => {
  const payment = startPayment("20 millis");
  await Effect.runPromise(Deferred.await(payment.started));

  await Effect.runPromise(Fiber.interrupt(payment.fiber));

  expect(payment.steps).toEqual([]);
  expect(payment.onLimit).toHaveBeenCalledOnce();
});

it("runs the finalizer of a stop only for a stop", async () => {
  const finalizer = vi.fn();
  const run = (work: Effect.Effect<unknown, unknown>) =>
    onStop(work, () => Effect.sync(finalizer));

  await Effect.runPromiseExit(run(Effect.fail(new Error("refused"))));
  await Effect.runPromiseExit(run(Effect.die(new Error("defect"))));
  await Effect.runPromiseExit(run(Effect.void));
  expect(finalizer).not.toHaveBeenCalled();

  const fiber = Effect.runFork(run(Effect.never));
  await Effect.runPromise(Fiber.interrupt(fiber));
  expect(finalizer).toHaveBeenCalledOnce();
});

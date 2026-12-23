import { Deferred, Effect } from "effect";
import { sleepUnrefEffect } from "../../core/utils/runtime-scope";

const STEERING_RESPONSE_TIMEOUT_MS = 10_000;

/** The waits of steering messages. All of them end with the provider run. */
export class CodexSteering {
  private turnStarted = Deferred.makeUnsafe<void, Error>();
  private readonly runEnded = Deferred.makeUnsafe<never, Error>();
  private readonly responses = new Map<
    string,
    Deferred.Deferred<void, Error>
  >();

  startTurn(): void {
    Deferred.doneUnsafe(this.turnStarted, Effect.void);
  }

  /** Makes later messages wait for the next turn. */
  expectTurn(): void {
    this.turnStarted = Deferred.makeUnsafe<void, Error>();
  }

  waitForTurn(): Effect.Effect<void, Error> {
    return this.waitFor(
      this.turnStarted,
      "Codex did not become ready for steering",
    );
  }

  /** Registers the request at once, so that no early answer is lost. */
  waitForResponse(requestId: string): Effect.Effect<void, Error> {
    const response = Deferred.makeUnsafe<void, Error>();
    this.responses.set(requestId, response);
    return this.waitFor(
      response,
      "Codex did not acknowledge the steering message",
    ).pipe(
      Effect.ensuring(Effect.sync(() => this.responses.delete(requestId))),
    );
  }

  /** Whether the response belongs to a steering message. */
  settleResponse(requestId: string, error?: Error): boolean {
    const response = this.responses.get(requestId);
    if (!response) return false;
    return Deferred.doneUnsafe(
      response,
      error ? Effect.fail(error) : Effect.void,
    );
  }

  close(): void {
    Deferred.doneUnsafe(
      this.runEnded,
      Effect.fail(
        new Error("The run ended before Codex took the steering message"),
      ),
    );
  }

  private waitFor(
    answer: Deferred.Deferred<void, Error>,
    timeoutMessage: string,
  ): Effect.Effect<void, Error> {
    return Effect.raceAllFirst([
      Deferred.await(answer),
      Deferred.await(this.runEnded),
      sleepUnrefEffect(STEERING_RESPONSE_TIMEOUT_MS).pipe(
        Effect.andThen(Effect.fail(new Error(timeoutMessage))),
      ),
    ]);
  }
}

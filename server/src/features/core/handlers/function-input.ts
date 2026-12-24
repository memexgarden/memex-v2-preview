import { Effect } from "effect";
import { readEffect } from "../utils/read-effect";
import { runHandlerEffect } from "./handler-effect";

class InvalidFunctionInputError extends Error {
  readonly httpStatus = 400;

  constructor(options: ErrorOptions) {
    super("The request body is not valid JSON", options);
    this.name = "InvalidFunctionInputError";
  }
}

/**
 * Reads the JSON input of a function call. Only a call without a body has an
 * empty input: a broken body must not start a write that needs no input.
 */
export function readFunctionInput(request: Request): Promise<unknown> {
  return runHandlerEffect(
    readEffect(() => request.text()).pipe(
      Effect.flatMap((body) =>
        body.trim() === ""
          ? Effect.succeed({})
          : Effect.try({
              try: (): unknown => JSON.parse(body),
              catch: (cause) => new InvalidFunctionInputError({ cause }),
            }),
      ),
    ),
    request,
  );
}

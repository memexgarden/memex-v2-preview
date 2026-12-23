import { afterEach, describe, expect, it, vi } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  invokeDirectFunction,
  invokeDirectStreamFunction,
} from "./direct-invoke";
import type { RegisteredUnaryFunctionName } from "~/features/cloud-functions/types";
import { registeredFunctionKinds } from "~/features/cloud-functions/utils/registry";

const unaryNames = Object.entries(registeredFunctionKinds)
  .filter(([, kind]) => kind === "unary")
  .map(([name]) => name as RegisteredUnaryFunctionName);
const viewNames = unaryNames.filter((name) =>
  /-(view|views|view-link|view-search)$/.test(name),
);
const sharingNames = unaryNames.filter(
  (name) => /shared|share-/.test(name) && !viewNames.includes(name),
);
const deps = { userId: "user" } as FunctionHandlerDeps;

function toHandlerName(name: string) {
  return name.replace(/-(\w)/g, (_match, letter: string) =>
    letter.toUpperCase(),
  );
}

/** A handler that tells which function was called, and with what. */
function createHandler(name: string) {
  return async (input: unknown, handlerDeps: unknown) => ({
    name,
    input,
    deps: handlerDeps,
  });
}

afterEach(() => {
  vi.resetModules();
});

describe("invokeDirectFunction", () => {
  it("covers the sharing and view functions", () => {
    expect(sharingNames).toHaveLength(21);
    expect(viewNames).toHaveLength(11);
  });

  it.each(sharingNames)("calls the sharing handler of %s", async (name) => {
    const path = `../../sharing/handlers/${name}.js`;
    vi.doMock(path, () => ({ [toHandlerName(name)]: createHandler(name) }));
    const input = { from: name } as never;
    expect(await invokeDirectFunction(name, input, deps)).toEqual({
      name,
      input,
      deps,
    });
    vi.doUnmock(path);
  });

  it("calls the view handler of each view function", async () => {
    vi.doMock("../../views/handlers/index.js", () =>
      Object.fromEntries(
        viewNames.map((name) => [toHandlerName(name), createHandler(name)]),
      ),
    );
    for (const name of viewNames) {
      const input = { from: name } as never;
      expect(await invokeDirectFunction(name, input, deps)).toEqual({
        name,
        input,
        deps,
      });
    }
    vi.doUnmock("../../views/handlers/index.js");
  });

  it("rejects a name that is not registered for the kind of call", async () => {
    await expect(
      invokeDirectFunction("stream-search" as never, {} as never, deps),
    ).rejects.toThrow(
      'Function "stream-search" is not registered for direct unary invocation',
    );
    await expect(
      invokeDirectStreamFunction("get-view" as never, {} as never, deps),
    ).rejects.toThrow(
      'Function "get-view" is not registered for direct stream invocation',
    );
  });
});

import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { clientDir } from "../paths";
import { createReactPlugins } from "./react-babel";

const SOURCE = `export function Example() {
    return <button type="button">Save</button>
}
`;

async function transformWithBabelPass(includeTestIds: boolean) {
  const plugins = createReactPlugins({ includeTestIds });
  // The test calls these two hooks without Vite. The cast through `unknown`
  // names only the part of the hook context and options that they read, which
  // Vite's own hook types do not accept.
  const babelPlugin = (await plugins[1]) as unknown as {
    outputOptions: (this: { meta: Record<string, unknown> }) => void;
    transform: {
      handler: (
        code: string,
        id: string,
        opts: Record<string, unknown>,
      ) => Promise<{ code: string } | string | null | undefined>;
    };
  };
  // Outside Vite the plugin reads its options in `outputOptions`.
  babelPlugin.outputOptions.call({ meta: {} });
  const result = await babelPlugin.transform.handler.call(
    {},
    SOURCE,
    resolve(clientDir, "src/features/example/ui/example.tsx"),
    { moduleType: "tsx" },
  );
  return typeof result === "string" ? result : (result?.code ?? "");
}

describe("createReactPlugins", () => {
  it("adds data-testid attributes when includeTestIds is set", async () => {
    expect(await transformWithBabelPass(true)).toContain("data-testid");
  });

  it("leaves data-testid out when includeTestIds is not set", async () => {
    const code = await transformWithBabelPass(false);
    // The React Compiler pass still ran.
    expect(code).toContain("Save");
    expect(code).not.toContain("data-testid");
  });
});

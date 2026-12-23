import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { AutoTaggingRuleEntity } from "@app/common/features/page-interactions/types";
import { AutoTaggingGlobalPlugin } from "./auto-tagging-global-plugin";
import { rule } from "./test-auto-tagging-manager-logic";

type Rules = AutoTaggingRuleEntity[];

function rules(...ids: string[]) {
  return ids.map((id) => rule(id)) as unknown as Rules;
}

async function setupPlugin() {
  const reads: (PromiseWithResolvers<Rules> & { signal: AbortSignal })[] = [];
  const methods = {
    getAutoTaggingRules: vi.fn(),
    createAutoTaggingRule: vi.fn(async () => ({ ruleId: "new-rule" })),
    updateAutoTaggingRule: vi.fn(async () => undefined),
    deleteAutoTaggingRule: vi.fn(async () => undefined),
  };
  // An RPC module takes the signal of one call as module({ signal }).
  const pageInteractions = Object.assign(
    ({ signal }: { signal: AbortSignal }) => ({
      ...methods,
      getAutoTaggingRules: () => {
        const read = { ...Promise.withResolvers<Rules>(), signal };
        reads.push(read);
        return read.promise;
      },
    }),
    methods,
  );
  const plugin = new AutoTaggingGlobalPlugin({
    pageInteractions,
  } as unknown as ConstructorParameters<typeof AutoTaggingGlobalPlugin>[0]);
  onTestFinished(() => plugin.cleanup());
  await plugin.initialize();
  return { plugin, reads, methods };
}

describe("AutoTaggingGlobalPlugin", () => {
  it("gives the newest rules to a caller whose read was replaced", async () => {
    const { plugin, reads } = await setupPlugin();
    const first = plugin.loadRulesIntoCache();
    const shared = plugin.loadRulesIntoCache();
    const forced = plugin.loadRulesIntoCache({ force: true });
    expect(reads.map(({ signal }) => signal.aborted)).toEqual([true, false]);

    reads[1].resolve(rules("new"));
    reads[0].resolve(rules("old"));
    for (const load of [first, shared, forced]) {
      expect((await load).map(({ id }) => id)).toEqual(["new"]);
    }
    expect(Object.keys(plugin.state.rulesById)).toEqual(["new"]);
  });

  it("finishes an accepted write whose refresh stops at cleanup", async () => {
    const { plugin, reads } = await setupPlugin();
    const first = plugin.createRule({ tag_id: "a" });
    await vi.waitFor(() => expect(reads).toHaveLength(1));
    const second = plugin.createRule({ tag_id: "b" });
    await vi.waitFor(() => expect(reads).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve));
    await plugin.cleanup();
    expect(reads[1].signal.aborted).toBe(true);
    expect(await Promise.all([first, second])).toEqual([
      "new-rule",
      "new-rule",
    ]);
  });

  it("starts no refresh for a write that finishes after cleanup", async () => {
    const { plugin, reads, methods } = await setupPlugin();
    const update = Promise.withResolvers<undefined>();
    methods.updateAutoTaggingRule.mockReturnValue(update.promise);
    const updating = plugin.updateRule("r1", { enabled: false });
    await plugin.cleanup();
    update.resolve(undefined);
    await updating;
    expect(reads).toHaveLength(0);
  });
});

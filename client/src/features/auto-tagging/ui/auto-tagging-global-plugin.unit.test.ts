import { describe, expect, it } from "vitest";
import { AutoTaggingGlobalPlugin } from "./auto-tagging-global-plugin";
import { RULES_TABLE, setupAutoTaggingApp } from "./test-auto-tagging-app";

describe("AutoTaggingGlobalPlugin", () => {
  it("gives the newest rules to a caller whose read was replaced", async () => {
    const { plugin, holdNext, insertRule } = await setupAutoTaggingApp();
    const old = holdNext(RULES_TABLE);
    const first = plugin.loadRulesIntoCache();
    const shared = plugin.loadRulesIntoCache();
    await old.reached;
    const ruleId = await insertRule();
    const forced = plugin.loadRulesIntoCache({ force: true });
    for (const load of [first, shared, forced]) {
      expect((await load).map(({ id }) => id)).toEqual([ruleId]);
    }
    old.release();
    await new Promise((resolve) => setTimeout(resolve));
    expect(Object.keys(plugin.state.rulesById)).toEqual([ruleId]);
  });

  it("finishes an accepted write whose refresh stops at cleanup", async () => {
    const { plugin, holdNext, birds, storedRules } =
      await setupAutoTaggingApp();
    const write = holdNext(RULES_TABLE);
    const creating = plugin.createRule({ tag_id: birds });
    await write.reached;
    const refresh = holdNext(RULES_TABLE);
    write.release();
    await refresh.reached;
    await plugin.cleanup();
    const ruleId = await creating;
    expect(await storedRules()).toMatchObject([{ id: ruleId }]);
  });

  it("starts no refresh for a write that finishes after cleanup", async () => {
    const { plugin, holdNext, insertRule, storedRules, paths } =
      await setupAutoTaggingApp();
    const ruleId = await insertRule();
    const write = holdNext(RULES_TABLE);
    const updating = plugin.updateRule(ruleId, { enabled: false });
    await write.reached;
    await plugin.cleanup();
    write.release();
    await updating;
    expect(await storedRules()).toMatchObject([{ id: ruleId, enabled: false }]);
    expect(paths.filter((path) => path === RULES_TABLE)).toHaveLength(1);
  });

  it("shows a load error when the background gives no rule list", async () => {
    const plugin = new AutoTaggingGlobalPlugin({
      pageInteractions: { getAutoTaggingRules: async () => undefined },
    } as unknown as ConstructorParameters<typeof AutoTaggingGlobalPlugin>[0]);
    await plugin.initialize();
    await expect(plugin.loadRulesIntoCache()).rejects.toThrow(TypeError);
    expect(plugin.state.loadState).toBe("error");
    await plugin.cleanup();
  });
});

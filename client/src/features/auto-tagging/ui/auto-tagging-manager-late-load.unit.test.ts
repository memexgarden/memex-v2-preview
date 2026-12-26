import { expect, it } from "vitest";
import type { AutoTaggingManagerLogic } from "./auto-tagging-manager-logic";
import { RULES_TABLE, setupManagerApp } from "./test-auto-tagging-app";
import { group } from "./test-auto-tagging-manager-logic";

const typedRule = group({ type: "keyword", text: "owl" });

it.each([
  {
    name: "the typed text that is not a rule yet",
    act: (logic: AutoTaggingManagerLogic) =>
      logic.setRulesTextError("Close the quote."),
    expected: { mode: "edit", rulesTextError: "Close the quote." },
  },
  {
    name: "the typed rule",
    act: (logic: AutoTaggingManagerLogic) =>
      logic.setRulesExpression(typedRule),
    expected: { mode: "edit", rulesExpression: typedRule },
  },
  {
    name: "the list after Back",
    act: (logic: AutoTaggingManagerLogic) => logic.goBack(),
    expected: { mode: "list" },
  },
])(
  "keeps $name when the rules of a tag's Add Rule load late",
  async ({ act, expected }) => {
    const app = await setupManagerApp({ isAddRuleOfTag: true });
    const { logic, plugin, birds, insertRule, holdNext } = app;
    expect(logic.state).toMatchObject({ mode: "edit", addTagIds: [birds] });
    const stored = await insertRule();
    const answer = holdNext(RULES_TABLE);
    const loading = logic.load();
    await answer.reached;

    act(logic);
    answer.release();
    await loading;

    expect(plugin.rules.map((rule) => rule.id)).toEqual([stored]);
    expect(logic.state).toMatchObject({ loadState: "success", ...expected });
  },
);

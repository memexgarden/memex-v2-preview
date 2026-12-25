import { Effect } from "effect";
import type { TypeSafeServiceInterface } from "../../typesafe/services/types";

type JevRequest = {
  state: { documents: Record<string, string> };
  questions: Record<string, { criteria?: Record<string, string> }>;
};
export type JevAnswers = {
  judge?: (documents: string[]) => boolean[];
  isBest?: (document: string) => boolean;
};

/** Jev, which answers from the texts it gets. */
export function answerAsJev({ judge, isBest }: JevAnswers) {
  const judged: string[][] = [];
  const answer = ({ state, questions }: JevRequest) => {
    const usage = { input_tokens: 1, output_tokens: 0 };
    if (questions.best?.criteria) {
      const probabilities = Object.fromEntries(
        Object.entries(questions.best.criteria).map(([key, text]) => [
          key,
          isBest?.(text) ? 0.9 : 0.05,
        ]),
      );
      return {
        model: "jev-test",
        answers: { best: { type: "choice", probabilities } },
        usage,
      };
    }
    if (!questions.d1) throw new Error("The test has no query classifier");
    const documents = Object.values(state.documents);
    judged.push(documents);
    if (!judge) throw new Error("The judge is down");
    const good = judge(documents);
    return {
      model: "jev-test",
      answers: Object.fromEntries(
        documents.map((_, index) => [
          `d${index + 1}`,
          { type: "noul", noul: good[index] ? 0.9 : 0.01 },
        ]),
      ),
      usage,
    };
  };
  const service = {
    hasApiKey: () => true,
    evaluate: (request: JevRequest) => Effect.sync(() => answer(request)),
  } as unknown as TypeSafeServiceInterface;
  return { judged, service };
}

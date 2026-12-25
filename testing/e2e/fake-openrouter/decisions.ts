import { overlap } from "./text.ts";

type Question =
  | { type: "choice"; instructions: string; criteria: Record<string, string> }
  | { type: "score"; instructions: string; criteria: unknown[] }
  | { type: "noul"; instructions: string };

interface DecisionRequest {
  model: string;
  state: unknown;
  questions: Record<string, Question>;
}

interface PageState {
  httpStatus?: number | null;
  integrity?: { visibleTextWords?: number };
}

/** The same floor as a page with a heading and nothing else. */
const MIN_PAGE_WORDS = 20;

function pageContent(state: unknown): string {
  const { httpStatus, integrity } = JSON.parse(String(state)) as PageState;
  if ((httpStatus ?? 200) >= 400) return "blocked";
  return (integrity?.visibleTextWords ?? 0) < MIN_PAGE_WORDS
    ? "still_loading"
    : "usable";
}

function bestDocument(
  state: unknown,
  criteria: Record<string, string>,
): string {
  const query = String(state).replace("User search query: ", "");
  const scores = Object.entries(criteria).map(
    ([id, text]) => [id, overlap(query, text)] as const,
  );
  return scores.reduce((best, next) => (next[1] > best[1] ? next : best))[0];
}

/** The answer for each choice that the backend asks for. */
function choose(
  id: string,
  { criteria, instructions }: Extract<Question, { type: "choice" }>,
  state: unknown,
): string {
  if (id === "content") return pageContent(state);
  if (id === "comparison") return "same_page_complete";
  if (id === "queryIntent") return "specific-content-question";
  if (id === "platform" || id === "mediaKind") return "unspecified";
  if (id === "best") return bestDocument(state, criteria);
  if (instructions.startsWith("Which specific named identity")) return "none";
  throw new Error(`no answer for the choice "${id}"`);
}

function answerChoice(
  id: string,
  question: Extract<Question, { type: "choice" }>,
  state: unknown,
) {
  const choice = choose(id, question, state);
  const keys = Object.keys(question.criteria);
  if (!keys.includes(choice)) {
    throw new Error(`the choice "${id}" no longer has the option "${choice}"`);
  }
  return {
    type: "choice",
    choice,
    probabilities: Object.fromEntries(
      keys.map((key) => [key, key === choice ? 1 : 0]),
    ),
    confidence: 1,
  };
}

function answerMatch(id: string, state: unknown) {
  const { search_query: query, documents } = state as {
    search_query?: string;
    documents?: Record<string, string>;
  };
  const document = documents?.[id];
  if (query === undefined || document === undefined) {
    throw new Error(`no answer for the question "${id}"`);
  }
  return { type: "noul", noul: overlap(query, document) };
}

export function answerDecisions({ model, state, questions }: DecisionRequest) {
  return {
    id: "fake-decision",
    model,
    answers: Object.fromEntries(
      Object.entries(questions).map(([id, question]) => {
        if (question.type === "choice") {
          return [id, answerChoice(id, question, state)];
        }
        if (question.type === "noul") return [id, answerMatch(id, state)];
        throw new Error(`no answer for the score "${id}"`);
      }),
    ),
    usage: { input_tokens: 1, output_tokens: 0 },
  };
}

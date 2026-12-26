import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { expect, test } from "vitest";
import { answerOpenRouter } from "../../../../../testing/e2e/fake-openrouter/answer";
import { answerOpenLibrary } from "../../../../../testing/e2e/fake-openrouter/open-library";
import { FAKE_OPENROUTER_KEY } from "../../../../../testing/e2e/fake-openrouter/key";
import { parseTypeSafeResponse } from "../../typesafe/services/evaluation/types";

function ask(path: string, body?: object, key = FAKE_OPENROUTER_KEY) {
  return answerOpenRouter(
    new Request(`https://openrouter.ai/api/${path}`, {
      method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${key}` },
      body: body && JSON.stringify(body),
    }),
  );
}

function chat(system: string, user: string) {
  return ask("v1/chat/completions", {
    model: "a-model",
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  });
}

test("only the fake key works, and a real key stays unused", async () => {
  expect((await ask("v1/key")).status).toBe(200);
  expect((await ask("v1/key", undefined, "sk-or-v1-other")).status).toBe(401);
  const refused = await ask("v1/embeddings", { input: "a" }, "sk-or-v1-other");
  expect(refused.status).toBe(401);
});

test("a request without an answer fails and says so in the log", () =>
  withExpectedConsoleCalls({
    expectations: [
      {
        method: "error",
        messageMatches: /^\[fake-openrouter\] .*Write a poem/,
      },
      { method: "error", messageMatches: /v1\/unknown/ },
    ],
    run: async () => {
      expect((await chat("Write a poem.", "About tea")).status).toBe(400);
      expect((await ask("v1/unknown", {})).status).toBe(400);
    },
  }));

test("a book search without a recording fails and says so in the log", () =>
  withExpectedConsoleCalls({
    expectations: [
      { method: "error", messageMatches: /^\[fake-openrouter\] .*title=Emma/ },
    ],
    run: async () => {
      const url = "https://openlibrary.org/search.json?title=Emma";
      expect(answerOpenLibrary(new Request(url)).status).toBe(400);
    },
  }));

test("texts that share words get closer embeddings", async () => {
  const response = await ask("v1/embeddings", {
    model: "a-model",
    dimensions: 1536,
    input: ["kefir grains", "How to make kefir", "Plate tectonics"],
  });
  const { data } = (await response.json()) as {
    data: { embedding: number[] }[];
  };
  const [query, near, far] = data.map(({ embedding }) => embedding);
  const similarity = (a: number[], b: number[]) =>
    a.reduce((sum, value, index) => sum + value * b[index]!, 0);
  expect(query!.length).toBe(1536);
  expect(similarity(query!, near!)).toBeGreaterThan(similarity(query!, far!));
});

test("decisions have the shape that the backend reads", async () => {
  const questions = {
    d1: { type: "noul", instructions: "Is document d1 a good match?" },
    d2: { type: "noul", instructions: "Is document d2 a good match?" },
  } as const;
  const response = await ask("alpha/decisions", {
    model: "jev",
    state: {
      search_query: "kefir",
      documents: { d1: "Kefir is a drink", d2: "Plate tectonics" },
    },
    questions,
  });
  const { answers } = parseTypeSafeResponse(await response.json(), questions);
  expect([answers.d1.noul, answers.d2.noul]).toEqual([1, 0]);
});

test("the first page of a PDF gives the title of the test paper", async () => {
  const contentOf = async (response: Response) =>
    ((await response.json()) as { choices: [{ message: { content: string } }] })
      .choices[0].message.content;
  const page = await contentOf(
    await chat(
      "",
      "Transcribe this PDF page verbatim in markdown.\n\nPage number: 1.",
    ),
  );
  // The backend puts a page on one line before it asks for the title.
  const pages = `Page 1:\n${page.replace(/\s+/g, " ")}\nPage 2:\nMore text.`;
  const metadata = await contentOf(
    await chat("", `You are extracting bibliographic metadata\n${pages}`),
  );
  expect(JSON.parse(metadata)).toMatchObject({
    title: "Attention Is All You Need",
    confidence: { title: "high" },
  });
});

/** The model that checks a saved page accepts each page. */
export const approvePage: typeof fetch = async (_input, init) => {
  const { model, questions } = JSON.parse(String(init?.body)) as {
    model: string;
    questions: Record<string, { criteria: Record<string, string> }>;
  };
  const approved = ["usable", "same_page_complete"];
  const answers = Object.entries(questions).map(([name, { criteria }]) => {
    const choice = approved.find((answer) => answer in criteria);
    if (!choice) throw new Error(`No test answer for the question ${name}`);
    const probabilities = Object.keys(criteria).map((answer) => [
      answer,
      answer === choice ? 1 : 0,
    ]);
    return [
      name,
      {
        type: "choice",
        choice,
        confidence: 1,
        probabilities: Object.fromEntries(probabilities),
      },
    ];
  });
  return Response.json({
    model,
    answers: Object.fromEntries(answers),
    usage: { input_tokens: 1, output_tokens: 1 },
  });
};

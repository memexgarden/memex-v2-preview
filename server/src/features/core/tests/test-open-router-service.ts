import type {
  OpenRouterChatOptions,
  SearchRewriteResult,
  OpenRouterServiceInterface,
  OpenRouterUsageMetadata,
} from "../../open-router/types";
import type { TestOpenRouterMockArgsMap } from "./test-services-helpers";
import {
  ZERO_USAGE,
  buildLocalSpeakerIdentificationResponse,
  buildLocalStructuredCandidateResponse,
  buildLocalStructuredSummaryResponse,
  createDeterministicEmbedding,
  extractLocalSummaryInput,
  normalizeLocalChatText,
  type TestOpenRouterChatResponse,
} from "./test-open-router-responses";

export type TestOpenRouterServiceOptions = {
  chatResponse?:
    | TestOpenRouterChatResponse
    | ((
        options: OpenRouterChatOptions,
      ) => MaybePromise<TestOpenRouterChatResponse>);
  embeddingsByInput?: Record<string, number[]>;
  evaluateChatSearchNeedByQuestion?: Record<
    string,
    { action: "reuse-existing" | "search"; rationale?: string }
  >;
  planChatSearchQueriesByInput?: Record<string, string[]>;
  translateQueryByInput?: Record<string, string>;
  throwOnUnexpectedEmbeddingInput?: boolean;
};

type MaybePromise<T> = T | Promise<T>;

type TestOpenRouterStreamResponse =
  | AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown>
  | AsyncIterable<string>;

type TestOpenRouterMockResponseMap = {
  chat:
    | TestOpenRouterChatResponse
    | ((
        options: OpenRouterChatOptions,
      ) => MaybePromise<TestOpenRouterChatResponse>);
  streamChat:
    | TestOpenRouterStreamResponse
    | ((
        options: OpenRouterChatOptions,
      ) => MaybePromise<TestOpenRouterStreamResponse>);
  generateEmbedding: number[] | ((text: string) => MaybePromise<number[]>);
  generateEmbeddings:
    number[][] | ((texts: string[]) => MaybePromise<number[][]>);
  generateImageEmbedding:
    number[] | ((imageUrl: string) => MaybePromise<number[]>);
  evaluateChatSearchNeed:
    | { action: "reuse-existing" | "search"; rationale?: string }
    | ((input: {
        question: string;
        recentMessages: Array<{ role: string; content: string }>;
        existingReferenceCount: number;
      }) => MaybePromise<{
        action: "reuse-existing" | "search";
        rationale?: string;
      }>);
  planChatSearchQueries: string[] | ((query: string) => MaybePromise<string[]>);
  translateQuery: string | ((query: string) => MaybePromise<string>);
  rewriteSearchQuery:
    | SearchRewriteResult
    | ((query: string) => MaybePromise<SearchRewriteResult>);
};

type TestOpenRouterMockMethodName = keyof TestOpenRouterMockResponseMap;

type TestOpenRouterMockResultMap = {
  chat: TestOpenRouterChatResponse;
  streamChat: TestOpenRouterStreamResponse;
  generateEmbedding: number[];
  generateEmbeddings: number[][];
  generateImageEmbedding: number[];
  evaluateChatSearchNeed: {
    action: "reuse-existing" | "search";
    rationale?: string;
  };
  planChatSearchQueries: string[];
  translateQuery: string;
  rewriteSearchQuery: SearchRewriteResult;
};

type TestOpenRouterMockHandlerMap = {
  [MethodName in TestOpenRouterMockMethodName]: (
    ...args: TestOpenRouterMockArgsMap[MethodName]
  ) => Promise<TestOpenRouterMockResultMap[MethodName]>;
};

type TestOpenRouterMockHandler =
  TestOpenRouterMockHandlerMap[TestOpenRouterMockMethodName];

export class TestOpenRouterService implements OpenRouterServiceInterface {
  public readonly chatCalls: OpenRouterChatOptions[] = [];
  public readonly embeddingInputs: string[] = [];
  public readonly imageEmbeddingInputs: string[] = [];
  public readonly translateQueryInputs: string[] = [];
  private readonly defaultMockResponses = new Map<
    TestOpenRouterMockMethodName,
    TestOpenRouterMockHandler
  >();
  private readonly mockResponses = new Map<
    TestOpenRouterMockMethodName,
    TestOpenRouterMockHandler
  >();

  constructor(private options: TestOpenRouterServiceOptions = {}) {
    if (this.options.chatResponse) {
      this.setResponseHandler(
        this.defaultMockResponses,
        "chat",
        this.options.chatResponse,
      );
    }

    if (
      this.options.embeddingsByInput ||
      this.options.throwOnUnexpectedEmbeddingInput
    ) {
      this.setResponseHandler(
        this.defaultMockResponses,
        "generateEmbedding",
        async (text: string) => {
          const configuredEmbedding = this.options.embeddingsByInput?.[text];
          if (configuredEmbedding) {
            return configuredEmbedding;
          }
          if (this.options.throwOnUnexpectedEmbeddingInput) {
            throw new Error(
              `Unexpected embedding input: ${text.slice(0, 120)}`,
            );
          }
          return createDeterministicEmbedding(text);
        },
      );
    }

    if (this.options.translateQueryByInput) {
      this.setResponseHandler(
        this.defaultMockResponses,
        "translateQuery",
        async (query: string) =>
          this.options.translateQueryByInput?.[query] ?? query,
      );
    }

    if (this.options.evaluateChatSearchNeedByQuestion) {
      this.setResponseHandler(
        this.defaultMockResponses,
        "evaluateChatSearchNeed",
        async (input) =>
          this.options.evaluateChatSearchNeedByQuestion?.[input.question] ?? {
            action:
              input.existingReferenceCount > 0 ? "reuse-existing" : "search",
          },
      );
    }

    if (this.options.planChatSearchQueriesByInput) {
      this.setResponseHandler(
        this.defaultMockResponses,
        "planChatSearchQueries",
        async (query: string) =>
          this.options.planChatSearchQueriesByInput?.[query] ?? [query],
      );
    }
  }

  private setResponseHandler<MethodName extends TestOpenRouterMockMethodName>(
    target: Map<TestOpenRouterMockMethodName, TestOpenRouterMockHandler>,
    methodName: MethodName,
    response: TestOpenRouterMockResponseMap[MethodName],
  ): void {
    if (typeof response === "function") {
      target.set(
        methodName,
        response as TestOpenRouterMockHandlerMap[MethodName],
      );
      return;
    }

    target.set(
      methodName,
      (async () => response) as TestOpenRouterMockHandlerMap[MethodName],
    );
  }

  private getResponseHandler<MethodName extends TestOpenRouterMockMethodName>(
    methodName: MethodName,
  ): TestOpenRouterMockHandlerMap[MethodName] | null {
    return (this.mockResponses.get(methodName) ??
      this.defaultMockResponses.get(methodName) ??
      null) as TestOpenRouterMockHandlerMap[MethodName] | null;
  }

  setMockResponse<MethodName extends TestOpenRouterMockMethodName>(
    methodName: MethodName,
    response: TestOpenRouterMockResponseMap[MethodName],
  ): void {
    this.setResponseHandler(this.mockResponses, methodName, response);
  }

  clearMockResponse(methodName: TestOpenRouterMockMethodName): void {
    this.mockResponses.delete(methodName);
  }

  clearAllMocks(): void {
    this.mockResponses.clear();
  }

  hasApiKey(): boolean {
    return false;
  }

  async supportsChat() {
    return true;
  }

  supportsEmbeddings = async () => true;

  async listModels() {
    return [];
  }

  async chat(
    options: OpenRouterChatOptions,
  ): Promise<TestOpenRouterChatResponse> {
    this.chatCalls.push(options);

    const userPrompt = options.messages
      .filter((message) => message.role === "user")
      .map((message) =>
        typeof message.content === "string" ? message.content : "",
      )
      .join("\n");
    const systemPrompt = options.messages
      .filter((message) => message.role === "system")
      .map((message) =>
        typeof message.content === "string" ? message.content : "",
      )
      .join("\n");

    const explicitMockResponse = this.mockResponses.get("chat") as
      TestOpenRouterMockHandlerMap["chat"] | undefined;
    if (explicitMockResponse) {
      return explicitMockResponse(options);
    }

    if (userPrompt.includes("Transcript window batch")) {
      return buildLocalStructuredCandidateResponse(userPrompt);
    }
    if (userPrompt.includes("Extracted candidates:")) {
      return buildLocalStructuredSummaryResponse(systemPrompt, userPrompt);
    }
    const speakerIdentificationResponse =
      buildLocalSpeakerIdentificationResponse(systemPrompt);
    if (speakerIdentificationResponse) {
      return speakerIdentificationResponse;
    }

    const defaultMockResponse = this.defaultMockResponses.get("chat") as
      TestOpenRouterMockHandlerMap["chat"] | undefined;
    if (defaultMockResponse) {
      return defaultMockResponse(options);
    }

    const summaryInput = extractLocalSummaryInput(userPrompt);
    if (summaryInput) {
      const maxLength = userPrompt.includes("Summary to condense:\n")
        ? 500
        : 1200;
      return {
        content: normalizeLocalChatText(summaryInput, maxLength),
        usage: ZERO_USAGE,
      };
    }

    throw new Error(
      "Test OpenRouter service has no configured mock response for chat()",
    );
  }

  streamChat(options: OpenRouterChatOptions) {
    const mockResponse = this.getResponseHandler("streamChat");
    if (mockResponse) {
      return (async function* () {
        const response = await mockResponse(options);
        if (
          response &&
          typeof response === "object" &&
          "next" in response &&
          typeof response.next === "function"
        ) {
          return yield* response as AsyncGenerator<
            string,
            OpenRouterUsageMetadata | undefined,
            unknown
          >;
        }

        if (
          response &&
          typeof response === "object" &&
          Symbol.asyncIterator in response
        ) {
          for await (const chunk of response as AsyncIterable<string>) {
            yield chunk;
          }
          return undefined;
        }

        return undefined;
      })();
    }

    const SHOULD_NEVER_YIELD = process.env.NODE_ENV === "__never__";
    return (async function* () {
      if (SHOULD_NEVER_YIELD) {
        yield "";
      }
      throw new Error(
        "Test OpenRouter service has no configured mock response for streamChat()",
      );
    })();
  }

  async openChatStream(options: OpenRouterChatOptions) {
    return this.streamChat(options);
  }

  async generateEmbedding(text: string): Promise<number[]> {
    this.embeddingInputs.push(text);

    const mockResponse = this.getResponseHandler("generateEmbedding");
    if (mockResponse) {
      return mockResponse(text);
    }
    return createDeterministicEmbedding(text);
  }

  async generateEmbeddings(texts: string[]): Promise<number[][]> {
    const mockResponse = this.getResponseHandler("generateEmbeddings");
    if (mockResponse) {
      this.embeddingInputs.push(...texts);
      return mockResponse(texts);
    }

    return Promise.all(texts.map((text) => this.generateEmbedding(text)));
  }

  async generateImageEmbedding(imageUrl: string): Promise<number[]> {
    this.imageEmbeddingInputs.push(imageUrl);

    const mockResponse = this.getResponseHandler("generateImageEmbedding");
    if (mockResponse) {
      return mockResponse(imageUrl);
    }
    return createDeterministicEmbedding(imageUrl);
  }

  async evaluateChatSearchNeed(input: {
    question: string;
    recentMessages: Array<{ role: string; content: string }>;
    existingReferenceCount: number;
  }): Promise<{ action: "reuse-existing" | "search"; rationale?: string }> {
    const mockResponse = this.getResponseHandler("evaluateChatSearchNeed");
    if (mockResponse) {
      return mockResponse(input);
    }

    return {
      action: input.existingReferenceCount > 0 ? "reuse-existing" : "search",
    };
  }

  async planChatSearchQueries(query: string): Promise<string[]> {
    const mockResponse = this.getResponseHandler("planChatSearchQueries");
    if (mockResponse) {
      return mockResponse(query);
    }

    return [await this.translateQuery(query)];
  }

  async rewriteSearchQuery(query: string): Promise<SearchRewriteResult> {
    const mockResponse = this.getResponseHandler("rewriteSearchQuery");
    if (mockResponse) {
      return mockResponse(query);
    }

    return {
      embeddingQuery: await this.translateQuery(query),
      detectedContentTypes: [],
    };
  }

  async translateQuery(query: string): Promise<string> {
    this.translateQueryInputs.push(query);

    const mockResponse = this.getResponseHandler("translateQuery");
    if (mockResponse) {
      return mockResponse(query);
    }

    return query;
  }

  clearRecordedCalls(): void {
    this.chatCalls.length = 0;
    this.embeddingInputs.length = 0;
    this.imageEmbeddingInputs.length = 0;
    this.translateQueryInputs.length = 0;
  }
}

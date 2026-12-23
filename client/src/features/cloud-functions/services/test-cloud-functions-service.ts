import { Effect } from "effect";
import { runCloudFunctionTask } from "../utils/cloud-function-task";
import type {
  CloudFunctionMap,
  CloudFunctionsServiceInterface,
  CloudFunctionName,
  CloudFunctionCallOptions,
} from "@app/common/features/cloud-functions/services/types";
import type {
  SaveContentFunctionInput,
  SaveContentFunctionOutput,
} from "@app/common/features/page-interactions/handlers/types";

export class TestCloudFunctionsService implements CloudFunctionsServiceInterface {
  readonly sessionMode = "independent";

  private mockResponses: Map<
    string,
    (data?: Record<string, unknown>) => Promise<unknown>
  > = new Map();

  setMockResponse(
    functionName: string,
    response: unknown | ((data?: Record<string, unknown>) => Promise<unknown>),
  ): void {
    if (typeof response === "function") {
      this.mockResponses.set(
        functionName,
        response as (data?: Record<string, unknown>) => Promise<unknown>,
      );
    } else {
      this.mockResponses.set(functionName, async () => response);
    }
  }

  clearMockResponse(functionName: string): void {
    this.mockResponses.delete(functionName);
  }

  clearAllMocks(): void {
    this.mockResponses.clear();
  }

  callFunction<Input extends SaveContentFunctionInput>(
    name: "save-content-entity",
    input: Input,
    options?: CloudFunctionCallOptions<"save-content-entity">,
  ): Promise<SaveContentFunctionOutput<Input>>;
  callFunction<
    Name extends Exclude<keyof CloudFunctionMap, "save-content-entity">,
  >(
    name: Name,
    input: CloudFunctionMap[Name]["input"],
    options?: CloudFunctionCallOptions<Name>,
  ): Promise<CloudFunctionMap[Name]["output"]>;
  callFunction(
    name: CloudFunctionName,
    input: Record<string, unknown>,
    options?: CloudFunctionCallOptions,
  ) {
    return runCloudFunctionTask({
      name,
      signal: options?.signal,
      task: () =>
        Effect.tryPromise({
          try: () => this.call(name, input),
          catch: (error) => error,
        }),
    });
  }

  call: CloudFunctionsServiceInterface["call"] = async <T = unknown>(
    functionName: string,
    data: Record<string, unknown> = {},
  ) => {
    const mockResponse = this.mockResponses.get(functionName);
    if (mockResponse) {
      return (await mockResponse(data)) as T;
    }

    return {} as T;
  };

  streamCall: CloudFunctionsServiceInterface["streamCall"] = async <
    ChunkType = unknown,
    T = unknown,
  >(
    functionName: string,
    data: Record<string, unknown> = {},
    options: { signal?: AbortSignal; accessToken?: string } = {},
  ): Promise<{
    data: Promise<T>;
    stream: AsyncIterable<ChunkType>;
  }> => {
    const mockResponse = this.mockResponses.get(functionName);
    const result = (mockResponse ? await mockResponse(data) : {}) as T;

    // Create a simple async iterable that yields nothing
    const emptyStream: AsyncIterable<ChunkType> = {
      async *[Symbol.asyncIterator]() {
        // Yield nothing
        if (options.signal?.aborted) {
          yield* [];
        }
      },
    };

    return {
      data: Promise.resolve(result),
      stream: emptyStream,
    };
  };

  streamJsonCall: CloudFunctionsServiceInterface["streamJsonCall"] = async <
    ChunkType = unknown,
    T = unknown,
  >(
    functionName: string,
    data: Record<string, unknown> = {},
  ): Promise<{
    data: Promise<T>;
    stream: AsyncIterable<ChunkType>;
  }> => {
    const mockResponse = this.mockResponses.get(functionName);
    const result = mockResponse ? await mockResponse(data) : undefined;

    const streamSource =
      result &&
      typeof result === "object" &&
      "stream" in result &&
      (result as { stream?: unknown }).stream != null
        ? (result as { stream: unknown }).stream
        : result;

    const stream: AsyncIterable<ChunkType> =
      streamSource &&
      typeof streamSource === "object" &&
      Symbol.asyncIterator in streamSource
        ? (streamSource as AsyncIterable<ChunkType>)
        : Array.isArray(streamSource)
          ? {
              async *[Symbol.asyncIterator]() {
                yield* streamSource as ChunkType[];
              },
            }
          : {
              async *[Symbol.asyncIterator]() {
                yield* [];
              },
            };

    const responseData =
      result && typeof result === "object" && "data" in result
        ? (result as { data?: T }).data
        : undefined;

    return {
      data: Promise.resolve(responseData as T),
      stream,
    };
  };

  fetchTweet: CloudFunctionsServiceInterface["fetchTweet"] = (input) =>
    this.call("fetch-tweet", input as unknown as Record<string, unknown>);

  fetchFavicon: CloudFunctionsServiceInterface["fetchFavicon"] = (input) =>
    this.call("fetch-favicon", input as unknown as Record<string, unknown>);

  fetchYoutubeTranscript: CloudFunctionsServiceInterface["fetchYoutubeTranscript"] =
    (input) =>
      this.call(
        "fetch-youtube-transcript",
        input as unknown as Record<string, unknown>,
      );

  analyzeImageContent: CloudFunctionsServiceInterface["analyzeImageContent"] = (
    input,
  ) => this.call("analyze-image-content", input);

  saveLinkedInPost: CloudFunctionsServiceInterface["saveLinkedInPost"] = (
    input,
  ) => this.call("save-linked-in-post", input);

  fetchImageProxy: CloudFunctionsServiceInterface["fetchImageProxy"] = (
    input,
  ) => this.call("fetch-image-proxy", { url: input.url });
}

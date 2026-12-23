import type { CloudFunctionsServiceInterface } from "@app/common/features/cloud-functions/services/types";
import {
  readJsonStream,
  readTextStream,
  responseStream,
} from "./cloud-function-stream";

type StreamCalls = Pick<
  CloudFunctionsServiceInterface,
  "streamCall" | "streamJsonCall"
>;

export function createStreamCalls({
  open,
  isTransient,
  report,
}: {
  open: (...args: Parameters<StreamCalls["streamCall"]>) => Promise<Response>;
  isTransient: (error: unknown) => boolean;
  report: (error: unknown) => void;
}): StreamCalls {
  const streamCall = (async (
    functionName: string,
    data?: Record<string, unknown>,
    options: {
      signal?: AbortSignal;
      accessToken?: string;
      skipJwtCheck?: boolean;
    } = {},
  ) => {
    const response = await open(functionName, data, options);
    const body = response.body!;

    return {
      stream: responseStream({
        body,
        signal: options.signal,
        parse: readTextStream,
        report,
      }),
      data: Promise.resolve(undefined),
    };
  }) as CloudFunctionsServiceInterface["streamCall"];

  const streamJsonCall = (async <ChunkType = unknown, T = unknown>(
    functionName: string,
    data?: Record<string, unknown>,
    options: {
      signal?: AbortSignal;
      accessToken?: string;
      skipJwtCheck?: boolean;
    } = {},
  ) => {
    const response = await open(functionName, data, options);
    const body = response.body!;
    return {
      stream: responseStream({
        body,
        signal: options.signal,
        parse: (reader) => readJsonStream<ChunkType>(reader, isTransient),
        report,
      }),
      data: Promise.resolve(undefined as T),
    };
  }) as CloudFunctionsServiceInterface["streamJsonCall"];

  return { streamCall, streamJsonCall };
}

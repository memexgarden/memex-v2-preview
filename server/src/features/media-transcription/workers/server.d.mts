import type { IncomingMessage, Server, ServerResponse } from "node:http";

type InjectedOperation = (params: Record<string, unknown>) => Promise<unknown>;

export interface TranscriptionRequestHandlerOptions {
  logger?: {
    info: (message: string, fields?: Record<string, unknown>) => void;
  };
  reportRequestError?: (failure: {
    error: unknown;
    requestId: string;
  }) => void | Promise<void>;
  convertImageBufferToWebp?: InjectedOperation;
  convertRemoteImageToWebpAndUpload?: InjectedOperation;
  transcribeMediaUrlDirect?: InjectedOperation;
}

/** Ends all work: waits for open requests up to `drainMs`, then cuts them. */
type StopWork = (options?: { drainMs?: number }) => Promise<void>;

export function ensureFfmpegAvailable(): Promise<void>;
export function createServer(
  options?: TranscriptionRequestHandlerOptions,
): Server & { stopWork: StopWork };
export function createTranscriptionRequestHandler(
  options?: TranscriptionRequestHandlerOptions,
): ((
  request: IncomingMessage,
  response: ServerResponse,
  url?: URL,
  requestId?: string | string[],
) => Promise<void>) & { stop: StopWork };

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

export function ensureFfmpegAvailable(requestId?: string): Promise<void>;
export function createServer(
  options?: TranscriptionRequestHandlerOptions,
): Server;
export function createTranscriptionRequestHandler(
  options?: TranscriptionRequestHandlerOptions,
): (
  request: IncomingMessage,
  response: ServerResponse,
  url?: URL,
  requestId?: string | string[],
) => Promise<void>;

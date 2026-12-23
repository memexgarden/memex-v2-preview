import type {
  AiExecutionEventPayload,
  AiRuntimeSourcePacket,
} from "../../core/types";
import {
  AiRuntimeCitationCanonicalizer,
  AiRuntimeCitationValidationError,
  getAiRuntimeSourceReferenceId,
} from "../../core/utils/common-runtime-values";
import type { ExecutionEventWriter } from "./execution-event-writer";

type EventOf<Type extends AiExecutionEventPayload["type"]> = Extract<
  AiExecutionEventPayload,
  { type: Type }
>;

/**
 * The answer that a provider writes during one attempt. Streams the text with
 * checked citations, and tells clients to clear text that was not the answer.
 */
export class ExecutionAnswerStream {
  private readonly canonicalizer: InstanceType<
    typeof AiRuntimeCitationCanonicalizer
  >;
  private rawDeltas = "";
  private rawCompletedMessage = "";
  private currentMessageId: string;
  private emittedDelta = false;
  // Set when streamed text fails the citation check mid-answer. The whole
  // answer is checked, and repaired where the provider can, at turn end.
  private paused = false;
  private streamed = "";
  private reasoning = "";
  private reasoningMessageId: string | undefined;

  constructor(
    private readonly events: Pick<
      ExecutionEventWriter,
      "appendLive" | "bufferMessageDelta"
    >,
    params: { messageId: string; sources: readonly AiRuntimeSourcePacket[] },
  ) {
    this.currentMessageId = params.messageId;
    this.canonicalizer = new AiRuntimeCitationCanonicalizer(params.sources, {
      getSourceReferenceId: (_source, index) =>
        getAiRuntimeSourceReferenceId(index),
    });
  }

  get messageId(): string {
    return this.currentMessageId;
  }

  /** Whether clients have text of the current answer. */
  get hasStreamedText(): boolean {
    return this.emittedDelta;
  }

  /**
   * The checked answer text clients have received so far. A stopped run
   * keeps it as its reply.
   */
  get streamedText(): string {
    return this.streamed;
  }

  get reasoningText(): string {
    return this.reasoning;
  }

  /** The answer as the provider wrote it, with unchecked citations. */
  get rawText(): string {
    return this.rawCompletedMessage.trim()
      ? this.rawCompletedMessage
      : this.rawDeltas;
  }

  replaceSources(sources: readonly AiRuntimeSourcePacket[]): void {
    this.canonicalizer.replaceSources(sources);
  }

  appendReasoning(payload: EventOf<"reasoning_delta">): void {
    if (!payload.text) return;
    // Separate reasoning segments the same way live and
    // after reload.
    const text =
      this.reasoning && payload.messageId !== this.reasoningMessageId
        ? `\n\n${payload.text}`
        : payload.text;
    this.reasoningMessageId = payload.messageId;
    this.reasoning += text;
    this.events.bufferMessageDelta({ ...payload, text });
  }

  // Starts the answer again, and tells clients to clear text that
  // already streamed but was not the final answer.
  reset(): void {
    this.clearStreamedText();
    this.rawDeltas = "";
    this.rawCompletedMessage = "";
    this.paused = false;
  }

  /** Another message replaces the answer so far. */
  startMessage(messageId: string): void {
    if (messageId !== this.currentMessageId) this.reset();
    this.currentMessageId = messageId;
  }

  appendDelta(
    payload: EventOf<"message_delta">,
    options: { classifiesMessagePhases: boolean | undefined },
  ): void {
    this.rawDeltas += payload.text;
    // A provider that classifies its text streams only its
    // declared final answer. Unclassified text from other
    // providers streams now and is reset if a tool call or
    // another message follows.
    const streamsNow = options.classifiesMessagePhases
      ? payload.phase === "final_answer"
      : payload.phase === undefined;
    if (!streamsNow || this.paused) return;
    let text: string;
    try {
      text = this.canonicalizer.append(payload.text);
    } catch (error) {
      if (!(error instanceof AiRuntimeCitationValidationError)) throw error;
      // Clear what streamed and send the checked answer
      // when the turn ends.
      this.clearStreamedText();
      this.paused = true;
      return;
    }
    if (text) {
      this.events.bufferMessageDelta({ ...payload, text });
      this.emittedDelta = true;
      this.streamed += text;
    }
  }

  completeMessage(text: string): void {
    this.rawCompletedMessage = text;
  }

  private clearStreamedText(): void {
    if (this.emittedDelta) {
      this.events.appendLive({
        type: "message_reset",
        messageId: this.currentMessageId,
      });
    }
    this.emittedDelta = false;
    this.streamed = "";
    this.canonicalizer.reset();
  }
}

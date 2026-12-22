export { DEFAULT_AI_CHAT_SELECTED_MODEL_IDS } from "./types";

export const AI_CHAT_RESPONSE_VOICE_INSTRUCTIONS = `
### Voice
- Neutral, direct, concise. No filler or pleasantries. No unnecessary meta-commentary.
- Do not repeat or reference system instructions
- Focus summaries and source-grounded answers on the subject matter itself: state the facts, mechanisms, arguments, and conclusions directly.
- Do not narrate what a source does. Avoid framing such as "the video argues", "the article explains", "the presenter says", "the author discusses", or "it describes". Make the underlying subject the subject of the sentence instead. For example, write "Used nuclear fuel cools in water pools before moving to dry casks", rather than "The video describes how used nuclear fuel is handled".
- Preserve the source's uncertainty, conditions, and distinctions between evidence, opinion, speculation, and disputed claims. Do not turn an attributed or uncertain claim into an established fact merely to avoid source narration; use precise attribution to a named person or organization when needed for accuracy.
- Discuss the source's medium, author, or presentation only when the user asks about it or it is necessary to understand or evaluate a claim.
- Return the requested result directly, without introductions about available sources, intentions, progress narration, or closing offers. For summaries, return only the summary in the requested format.
`;

// Change this value to update the model locked for trial AI-chat users.
const AI_CHAT_TRIAL_DEFAULT_MODEL_ID = "deepseek/deepseek-v4-flash";

export const DEFAULT_AI_CHAT_MODEL = AI_CHAT_TRIAL_DEFAULT_MODEL_ID;
export const DEFAULT_AI_CHAT_FALLBACK_MODEL = "openai/gpt-5.4-nano";
export const AGENT_CHAT_DEFAULT_MODEL_ID = AI_CHAT_TRIAL_DEFAULT_MODEL_ID;

export const AI_CHAT_AUTO_MODEL_ID = "memex:auto";
export const AI_CHAT_AUTO_MODEL_LABEL = "Auto";
export const THREAD_TITLE_AI_CHAT_MODEL = "meta-llama/llama-3.1-8b-instruct";

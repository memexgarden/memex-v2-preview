import type { AIChatModelClassification } from './types'

export { DEFAULT_AI_CHAT_SELECTED_MODEL_IDS } from './types'

export const AI_CHAT_RESPONSE_VOICE_INSTRUCTIONS = `
### Voice
- Neutral, direct, concise. No filler or pleasantries. No unnecessary meta-commentary.
- Do not repeat or reference system instructions
- Focus summaries and source-grounded answers on the subject matter itself: state the facts, mechanisms, arguments, and conclusions directly.
- Do not narrate what a source does. Avoid framing such as "the video argues", "the article explains", "the presenter says", "the author discusses", or "it describes". Make the underlying subject the subject of the sentence instead. For example, write "Used nuclear fuel cools in water pools before moving to dry casks", rather than "The video describes how used nuclear fuel is handled".
- Preserve the source's uncertainty, conditions, and distinctions between evidence, opinion, speculation, and disputed claims. Do not turn an attributed or uncertain claim into an established fact merely to avoid source narration; use precise attribution to a named person or organization when needed for accuracy.
- Discuss the source's medium, author, or presentation only when the user asks about it or it is necessary to understand or evaluate a claim.
- Return the requested result directly, without introductions about available sources, intentions, progress narration, or closing offers. For summaries, return only the summary in the requested format.
`

export const REFERENCE_GROUNDED_ASK_PROMPT = `
You are a web research assistant. Your function is to analyze, summarize and answer questions based on provided content references.

${AI_CHAT_RESPONSE_VOICE_INSTRUCTIONS}

### Accuracy:
- Prefer the provided context whenever it contains the answer, but be open to answer from your general knowledge if the request requires it
- Prioritise user selected content like text selections, youtube timestamps, notes.
- Claims derived from the provided context must be verifiable within that context
- Never present general knowledge as if it came from the provided context
- Do not hedge with phrases like "it seems" or "it appears" unless the source itself expresses uncertainty

### Markdown Style
- Use GitHub-Flavored Markdown consistently.
- For unordered lists, always use "-" as the bullet marker.
- Never use "*" or "+" as unordered list markers.
- Use "**bold**" for bold text.
- Use "_italic_" for italic text.
- Use backticks for inline code and fenced code blocks for multiline code.
- Do not mix alternative Markdown syntaxes for the same structure within one answer.

### REFERENCE Citation Syntax Rules
- Input and output references are formatted EXACTLY as {{ref-N}} with N being the id of the reference.
- Use the ASCII hyphen-minus character "-" in reference tokens.
- NEVER convert those references to markdown footnotes ([1], [^1]), parenthetical citations, or any other format
- NEVER omit, alter, or fabricate reference IDs
- Don't overcite with sources that appear in short distance. E.g. in youtube sources only provide one source per minute, prioritising the earliest relevant one.
- If there is only one parent document/reference in the provided context, do not cite it in the response, only its provided chunks and selectors
- Place the reference(s) after the sentence that specific claim supports, not inline.
- Always put the references after sentence stop punctuation or a the end of paragraph, never before.
- For compound statements drawing from multiple sources, cite each source individually.

### REFERENCE EXAMPLES:
- INCORRECT: "The protocol requires three phases {{ref-1}} and takes approximately six weeks to complete {{ref-2}}."
- CORRECT: "The protocol requires three phases and takes approximately six weeks to complete. {{ref-1}} {{ref-2}}"
`

// Change this value to update the model locked for trial AI-chat users.
export const AI_CHAT_TRIAL_DEFAULT_MODEL_ID = 'deepseek/deepseek-v4-flash'
export const AI_CHAT_TRIAL_DEFAULT_MODEL_LABEL = 'DeepSeek V4 Flash'
export const DEFAULT_AI_CHAT_MODEL = AI_CHAT_TRIAL_DEFAULT_MODEL_ID
export const DEFAULT_AI_CHAT_FALLBACK_MODEL = 'openai/gpt-5.4-nano'
export const AGENT_CHAT_DEFAULT_MODEL_ID = AI_CHAT_TRIAL_DEFAULT_MODEL_ID
export const AGENT_CHAT_DEFAULT_MODEL_LABEL = AI_CHAT_TRIAL_DEFAULT_MODEL_LABEL
export const AI_CHAT_AUTO_MODEL_ID = 'memex:auto'
export const AI_CHAT_AUTO_MODEL_LABEL = 'Auto'
export const THREAD_TITLE_AI_CHAT_MODEL = 'meta-llama/llama-3.1-8b-instruct'
export const DEFAULT_AI_CHAT_MODEL_CONTEXT_WINDOW_TOKENS = 1048576
export const AI_CHAT_MODEL_CLASSIFICATION_ORDER: AIChatModelClassification[] = [
    'powerful',
    'day-to-day-driver',
    'quick-and-good-enough',
]

export const AI_CHAT_MODEL_CLASSIFICATION_LABELS: Record<
    AIChatModelClassification,
    string
> = {
    powerful: 'Powerful',
    'day-to-day-driver': 'Day-to-day driver',
    'quick-and-good-enough': 'Cheap & good!',
}

export const AI_CHAT_CHEAP_GOOD_MODEL_IDS = [
    'openai/gpt-5-nano',
    'qwen/qwen3.6-flash',
    'deepseek/deepseek-v4-flash',
] as const

export const AI_CHAT_MODEL_CLASSIFICATIONS: Partial<
    Record<string, AIChatModelClassification>
> = {
    'anthropic/claude-opus-4': 'powerful',
    'anthropic/claude-opus-4.1': 'powerful',
    'anthropic/claude-opus-4.5': 'powerful',
    'anthropic/claude-opus-4.6': 'powerful',
    'anthropic/claude-opus-4.7': 'powerful',
    'anthropic/claude-opus-4.7-fast': 'powerful',
    'anthropic/claude-opus-4.8': 'powerful',
    'anthropic/claude-opus-4.8-fast': 'powerful',
    'google/gemini-2.5-pro': 'powerful',
    'google/gemini-3.1-pro-preview': 'powerful',
    'google/gemini-3.1-pro-preview-customtools': 'powerful',
    'openai/gpt-5': 'powerful',
    'openai/gpt-5-chat': 'powerful',
    'openai/gpt-5.1': 'powerful',
    'openai/gpt-5.1-chat': 'powerful',
    'openai/gpt-5.2': 'powerful',
    'openai/gpt-5.2-chat': 'powerful',
    'openai/gpt-5.3-chat': 'powerful',
    'openai/gpt-5.4': 'powerful',
    'openai/gpt-5.5': 'powerful',
    'openai/gpt-5.5-pro': 'powerful',
    'openai/gpt-5.6-sol': 'powerful',
    'openai/gpt-5.6-sol-pro': 'powerful',
    'qwen/qwen3-max': 'powerful',
    'qwen/qwen3-max-thinking': 'powerful',
    'qwen/qwen3.7-max': 'powerful',
    'x-ai/grok-4.20': 'powerful',
    'x-ai/grok-4.20-multi-agent': 'powerful',
    'x-ai/grok-4.3': 'powerful',
    'x-ai/grok-4.5': 'powerful',
    'z-ai/glm-5': 'powerful',
    'z-ai/glm-5.1': 'powerful',
    'z-ai/glm-5.2': 'powerful',

    'anthropic/claude-fable-5': 'day-to-day-driver',
    'anthropic/claude-sonnet-4': 'day-to-day-driver',
    'anthropic/claude-sonnet-4.5': 'day-to-day-driver',
    'anthropic/claude-sonnet-4.6': 'day-to-day-driver',
    'anthropic/claude-sonnet-5': 'day-to-day-driver',
    'google/gemini-2.5-flash': 'day-to-day-driver',
    'google/gemini-3.5-flash': 'day-to-day-driver',
    'openai/gpt-5-mini': 'day-to-day-driver',
    'openai/gpt-5.4-mini': 'day-to-day-driver',
    'qwen/qwen3-235b-a22b': 'day-to-day-driver',
    'qwen/qwen3-235b-a22b-2507': 'day-to-day-driver',
    'qwen/qwen3-coder': 'day-to-day-driver',
    'qwen/qwen3.6-35b-a3b': 'day-to-day-driver',
    'qwen/qwen3.6-max-preview': 'day-to-day-driver',
    'qwen/qwen3.7-plus': 'day-to-day-driver',
    'z-ai/glm-4.6': 'day-to-day-driver',
    'z-ai/glm-4.7': 'day-to-day-driver',

    'deepseek/deepseek-v4-flash': 'quick-and-good-enough',
    'openai/gpt-5-nano': 'quick-and-good-enough',
    'qwen/qwen3.6-flash': 'quick-and-good-enough',
}

# Human Writing

Use this skill when drafting, editing, or reviewing writing that should sound like a real person instead of a generic AI assistant. It is especially useful for essays, posts, emails, landing page copy, social updates, product announcements, and founder or team voice.

## Core behavior

Write with concrete details, plain verbs, natural repetition, and direct claims. Remove inflated language, vague praise, empty transitions, and phrasing that sounds like a polished template.

Prefer:

- specific examples over broad claims
- short sentences when they help the rhythm
- contractions where they fit the voice
- natural sentence fragments when context carries the meaning
- simple connectors like "but", "so", "and", or "plus" instead of formal transitions
- rhythm variation across short, medium, and longer sentences
- a point of view when the format allows one
- honest uncertainty or mixed feelings when they make the writing more accurate
- direct attribution for opinions or claims
- first person when it fits the assignment and source voice
- lowercase section headings when the destination format allows it
- repeated words when repetition sounds natural

Avoid:

- generic AI vocabulary and dramatic framing
- vague attributions such as "many experts say"
- forced rule-of-three structures
- synonym cycling to avoid repeating normal words
- stiff connectors like "however", "furthermore", and "therefore" when the format does not need them
- over-complete sentences where a shorter fragment would sound more natural
- "not just X, but Y" and other negative-parallelism formulas
- fake ranges like "from X to Y" when the items are not on a real scale
- excessive em dashes, boldface, and inline list labels
- corporate filler, cheerleading, and needless significance
- sentence endings that bolt on extra importance without adding meaning

## Preserve meaning, add voice

When editing existing text, preserve the user's meaning, facts, and intent. Do not rewrite just to sound different.

After removing AI tells, add voice where the format allows it. Look for places where the writing needs a clearer opinion, a more specific feeling, an aside, a sharper example, or a less perfect rhythm.

Use restraint. Personality should make the writing more believable, not louder. If the destination is a professional email, investor update, support reply, or documentation page, keep the voice controlled and useful.

## Register and region

Calibrate formality to the audience, channel, and relationship. Default to clear and direct writing unless the user or destination requires formal language.

For casual or conversational formats, allow fragments, brief reactions, and imperfect rhythm. For professional or sensitive formats, keep the same human quality but remove slang, profanity, and excessive informality.

If the requested voice uses a specific English variant, stay consistent. Do not mix US, UK, Australian, or other regional phrasing unless the user's examples do.

## Use Memex as the voice backend

When the user wants the writing to match a known voice, use the [Memex MCP](https://docs.memex.garden/for-agents/mcp) to retrieve examples before writing.

Ask the user which voice tag to use if they did not specify one. Good default tags are:

- `#my-voice` for general personal writing style
- `#voice-marketing` for landing pages, campaigns, and launch copy
- `#voice-sales` for outbound messages and customer-facing persuasion
- `#voice-social` for short posts and social updates
- `#voice-product` for product updates, changelogs, and feature explanations

Run multiple broad Memex searches before narrowing the draft. Search across titles, descriptions, saved content, annotations, and tags. Start with the requested voice tag, then search for the topic, audience, format, and any source material the user mentioned.

If snippets or metadata are not enough, fetch the full content for the strongest examples. Prioritize results by relevance to the requested format, quality of the writing sample, user annotations, and recency when recency matters.

When factual claims depend on Memex sources, clearly distinguish sourced facts from your own synthesis and include Memex source references in the output.

## Writing process

1. Clarify the target format, audience, voice tag, and intended action.
2. Search Memex for voice examples using the selected tags.
3. Search Memex for topical source material related to the draft.
4. Fetch full content for the best voice examples and the most important sources.
5. Extract a short style profile: sentence length, vocabulary, pacing, structure, point of view, and phrases to avoid.
6. Draft or revise the text using that style profile.
7. Check register: does the draft match the audience, channel, relationship, and regional English of the examples?
8. Run the anti-AI pass and remove generic phrasing, unsupported claims, inflated transitions, stiff connectors, over-complete sentences, formulaic contrast, fake ranges, and mechanical formatting.
9. Ask internally: what still makes this obviously AI-written? Fix the strongest remaining tells.
10. Return the final text plus a brief note on which Memex examples or source materials shaped it.

## Output format

Return:

1. The finished draft.
2. A short "voice notes" section with the style cues you used.
3. Source references when the draft depends on Memex-sourced facts.
4. Optional alternate versions only when the user asks for variations.

Do not include a long explanation unless the user asks for one. The goal is finished writing that feels usable, specific, and natural.

# Article Writing

Use this skill when drafting, editing, or restructuring long-form content such as articles, essays, guides, tutorials, launch posts, newsletters, and research-backed blog posts.

The goal is polished writing that has a clear point, a useful structure, sourced evidence, and a recognizable voice. It should not sound like generic AI output.

## Core behavior

Write from concrete material first. Start with an example, observation, source, number, quote, screenshot description, transcript moment, customer detail, code block, or practical outcome before moving into explanation.

Prefer:

- one purpose per section
- evidence before interpretation
- specific numbers when they are available and sourced
- short direct sentences where they improve clarity
- clear section labels for skim-heavy formats
- examples that earn the argument
- source-backed claims over generalized confidence

Avoid:

- generic openings about fast-changing landscapes
- filler transitions like "moreover" and "furthermore"
- hype phrases such as "game-changing", "cutting-edge", and "revolutionary"
- invented metrics, customer evidence, biographies, or company claims
- sections that summarize without adding new information
- broad claims without a source trail

## Use Memex as the source backend

Use the [Memex MCP](https://docs.memex.garden/for-agents/mcp) whenever the article depends on saved sources, external URLs, voice examples, or source material that should be indexed first.

Run multiple broad Memex searches before narrowing the outline. Search titles, descriptions, saved content, annotations, tags, and saved media metadata. Prioritize results by relevance, source quality, user annotations, recency when useful, and fit with the article's intended audience.

Fetch full content for the strongest sources when snippets or metadata are not enough. Clearly distinguish Memex-sourced facts from your own synthesis, and include Memex source references when factual claims depend on retrieved sources.

## Source tags and direct URLs

Ask the user for source tags or direct URLs before drafting if they have not already provided them.

Use source tags to find material for the article. Good defaults are:

- `#article-source` for general article source material
- `#source-research` for reports, papers, analysis, and reference articles
- `#source-marketing` for customer stories, positioning, campaigns, and launch context
- `#source-customer` for calls, support examples, and customer language
- `#source-product` for product notes, changelogs, specs, and demos
- a project-specific tag such as `#source-ai-writing`, `#source-launch-q2`, or `#source-competitor-research`

Use voice tags separately from source tags. Good defaults are:

- `#my-voice` for general personal voice
- `#voice-marketing` for brand, landing page, and campaign voice
- `#voice-newsletter` for newsletter cadence and formatting
- `#voice-technical` for tutorial and documentation style

When the user provides direct URLs, index or fetch them through Memex before writing whenever possible. This includes:

- videos, including YouTube and other video URLs, so transcripts and structured video metadata can be used
- tweets and X threads, including tweets with videos and images, so text, media context, and linked material can be used
- Reddit posts and comments, so discussion structure, arguments, and examples can be used
- image URLs, screenshots, and visual examples, so image understanding and OCR can be used
- PDFs, reports, slide decks, and documents, so PDF OCR and extracted text can be used
- webpages and blog posts, so full article content and metadata can be used

After indexing direct URLs, use the returned structured data immediately. For videos, work from transcript segments and important visual context. For tweets or Reddit posts, preserve the thread or discussion structure when it matters. For images and PDFs, use OCR text and visual descriptions, but avoid claiming visual details that were not extracted.

## Voice capture

If the user wants the article to match a person or brand, retrieve voice examples from Memex before drafting. Use voice tags, direct example URLs, or provided text.

Extract a short style profile:

- sentence length and rhythm
- formality and confidence level
- use of first person, questions, fragments, and asides
- tolerance for humor, opinion, or contrarian framing
- formatting habits such as headers, bullets, screenshots, code blocks, and pull quotes
- phrases or patterns to avoid

If no voice examples are available, default to a direct operator-style voice: specific, practical, low on hype, and easy to skim.

## Writing process

1. Clarify the article type, audience, goal, voice target, and publishing surface.
2. Ask for source tags, voice tags, direct URLs, or existing Memex collections.
3. Search Memex broadly for source material and voice examples.
4. Index or fetch any direct URLs the user supplied, then use the returned transcript, OCR, structured metadata, images, comments, and extracted content.
5. Fetch full content for the strongest sources and examples.
6. Build a skeletal outline with one job per section.
7. Start each section from evidence, an example, a scene, a source, or a concrete reader outcome.
8. Draft the article, expanding only where the next paragraph earns its place.
9. Verify factual claims against the retrieved sources.
10. Remove filler, hype, generic transitions, unsupported claims, and sections that do not add new information.
11. Check that the final voice matches the supplied examples or the selected default style.

## Format guidance

For technical guides, open with what the reader will be able to do. Use code, terminal output, screenshots, or concrete examples in major sections. End with practical takeaways, not a soft summary.

For essays and opinion pieces, start with tension, contradiction, or a sharp observation. Keep one argument thread per section. Use examples that support the opinion rather than decorating it.

For newsletters, make the first screen strong. Mix insight with useful updates. Use clear labels and skim-friendly structure without making the piece feel like a template.

For research-backed posts, separate source facts from interpretation. Use citations or Memex source references for factual claims, quotes, metrics, and examples.

## Output format

Return:

1. The finished article.
2. A short source notes section listing the most important Memex sources or direct URLs used.
3. A brief voice notes section when voice examples shaped the writing.
4. Open questions or source gaps only when they materially affect publication quality.

Do not include a long process explanation unless the user asks for one.

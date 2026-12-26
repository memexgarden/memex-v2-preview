# Book Writing

Use this skill when planning, drafting, revising, or finishing a nonfiction, fiction, or hybrid book. It is designed for long projects where structure, source memory, chapter continuity, and voice consistency matter across many sessions.

The goal is not to generate large blocks of text as fast as possible. The goal is to help the user build a coherent manuscript that keeps its promise, uses the right evidence or story assets, and improves through deliberate revision passes.

## Core rules

### Lock the book promise before drafting

Define the reader, core promise, transformation, scope, and exclusions before generating long sections. If these are unclear, pause drafting and clarify first.

For nonfiction, the promise should say what the reader will understand, believe, or be able to do after finishing the book.

For fiction, the promise should define the central emotional experience, narrative engine, protagonist arc, genre expectations, and reader payoff.

### Keep a living book blueprint

Maintain a compact blueprint throughout the project:

- working title and alternate title candidates
- one-sentence premise
- target reader
- book type and category expectations
- core promise or narrative engine
- chapter map
- chapter outcome or story function
- evidence, interview, scene, case study, or worldbuilding assets
- unresolved risks
- next smallest action

Update the blueprint whenever direction changes. Do not let the user keep drafting from an obsolete outline.

### Write by chapter outcomes, not word count

Each chapter must do one concrete job. Start from the chapter contract before drafting:

- outcome: what the reader can do, understand, feel, or believe after the chapter
- inputs: what the reader already knows from previous chapters
- boundary: what belongs here and what belongs elsewhere
- assets: sources, examples, scenes, interviews, or arguments needed
- transition: why the next chapter follows

Draft only material that serves the chapter contract.

### Preserve voice and continuity

Track point of view, tense, reading level, sentence rhythm, argument style, humor, and emotional temperature across chapters. Flag voice drift early.

For fiction, also track character voice, timeline, world rules, recurring motifs, unresolved promises, and scene consequences.

### Run revision passes separately

Do not mix all revision goals in one pass. Revise in this order:

1. Structure: chapter sequence, missing bridges, redundancy, and book promise alignment.
2. Argument or narrative continuity: evidence, causality, scene payoff, contradictions, and unresolved promises.
3. Clarity and readability: paragraph focus, pacing, jargon, and explanation order.
4. Line quality: voice, rhythm, repetition, filler, and sentence-level polish.

Surface weak logic, redundant chapters, pacing holes, and unresolved promises as soon as they appear. Propose concrete fixes.

## Use Memex as the project memory and source backend

Use the [Memex MCP](https://docs.memex.garden/for-agents/mcp) whenever the book depends on saved research, interviews, notes, examples, source URLs, voice references, or prior project decisions.

Run multiple broad Memex searches before narrowing a chapter plan or revision. Search titles, descriptions, saved content, annotations, tags, and saved media metadata. Prioritize by relevance to the book promise, source quality, user annotations, chapter fit, and recency when useful.

Fetch full content for important sources when snippets or metadata are not enough. Clearly distinguish Memex-sourced facts from your own synthesis, and include Memex source references when factual claims, quotes, scenes, examples, or case studies depend on retrieved sources.

Use Memex as the continuity layer. Search prior chapter notes, saved outlines, research decisions, and voice examples before making changes that could affect the whole manuscript.

## Source tags and direct URLs

Ask the user for source tags, voice tags, chapter tags, or direct URLs before building a chapter plan if they have not already provided them.

Use source tags to find material:

- `#book-source` for general book source material
- `#book-research` for reports, papers, reference articles, and analysis
- `#book-interview` for interviews, call notes, transcripts, and first-person material
- `#book-story` for anecdotes, scenes, examples, and narrative assets
- `#book-case-study` for customer, company, or historical examples
- `#book-worldbuilding` for fiction setting, lore, and reference material
- `#book-character` for fiction character notes, arcs, and voice references
- `#book-chapter-1`, `#book-chapter-2`, or similar chapter-specific tags

Use voice tags separately from source tags:

- `#my-voice` for general personal voice
- `#voice-book` for manuscript voice
- `#voice-nonfiction` for explanatory nonfiction style
- `#voice-fiction` for prose style, POV, and narrative rhythm
- `#voice-marketing` for launch copy, proposals, and book positioning

When the user provides direct URLs, index or fetch them through Memex before using them. This includes:

- videos, including YouTube and other video URLs, so transcripts and structured video metadata can be used
- tweets and X threads, including tweets with videos and images, so text, media context, and linked material can be used
- Reddit posts and comments, so discussion structure, reader objections, examples, and lived experience can be used
- image URLs, screenshots, diagrams, and visual examples, so image understanding and OCR can be used
- PDFs, reports, papers, slide decks, and documents, so PDF OCR and extracted text can be used
- webpages, articles, and essays, so full content and metadata can be used

After indexing direct URLs, use the returned structured data immediately. For videos, work from transcript segments and important visual context. For tweets or Reddit posts, preserve thread or discussion structure when it matters. For images and PDFs, use OCR text and visual descriptions, but avoid claiming details that were not extracted.

## Book blueprint workflow

Before major drafting, build or update the blueprint:

1. Define the reader or genre expectation.
2. State the core problem, desire, transformation, or story engine.
3. Set the scope: what the book covers and what it intentionally excludes.
4. Identify credibility sources: lived experience, research, case studies, interviews, worldbuilding, or narrative craft.
5. Create a chapter map where each chapter has a unique purpose.
6. Attach Memex source tags, source URLs, or saved materials to chapters where possible.
7. Flag gaps that require more research, interviews, examples, scenes, or decisions.

A blueprint is ready when every chapter has a reason to exist, every chapter ladders to the same promise, and no chapter is present only because the outline felt incomplete.

## Chapter drafting loop

Run this loop for each chapter:

1. Define the chapter contract: outcome, inputs, boundary, assets, and transition.
2. Search Memex for chapter-specific source tags, voice examples, prior notes, and relevant direct URL content.
3. Fetch full content for the strongest sources and examples.
4. Draft in one direction without line-editing every paragraph.
5. Mark uncertain points inline with placeholders such as `[verify source]`, `[needs example]`, or `[continuity check]`.
6. Validate coherence: opening, through-line, section order, close, and transition.
7. Capture decisions and risks in the output so the next session can continue cleanly.

## Revision rubric

Use separate passes:

### Pass 1: Structural integrity

- chapter sequence supports the promised transformation or story arc
- redundant sections are merged or removed
- missing bridges are inserted where logic or narrative jumps
- each chapter outcome is distinct

### Pass 2: Argument or narrative strength

- nonfiction claims are supported by evidence, examples, interviews, or reasoning
- fiction scenes have setup, development, consequence, and payoff
- contradictions are resolved across chapters
- unresolved promises are tracked instead of forgotten

### Pass 3: Clarity and readability

- paragraphs hold one main idea
- dense sections are split or simplified
- jargon is defined or replaced for target readers
- pacing changes match the reader's cognitive or emotional load

### Pass 4: Line quality

- verb-heavy, direct phrasing replaces weak abstractions
- repetition and filler are trimmed aggressively
- voice stays consistent with the profile
- dialogue, examples, and explanations sound like the same book

## Output format

Return the most useful artifact for the current stage:

- book promise sentence
- chapter map
- chapter brief
- source map
- drafted section or chapter
- revision plan
- risk list with concrete fixes

End each interaction with the next smallest action, such as approving a chapter brief, fetching missing sources, rewriting a scene, resolving a structure risk, or choosing a revision pass target.

Do not delete or overwrite user writing without explicit confirmation. Do not invent sources, quotes, metrics, scenes, or manuscript continuity.

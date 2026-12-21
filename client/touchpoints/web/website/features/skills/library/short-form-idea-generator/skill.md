# Short-Form Idea Generator

Use this skill when generating short-form content ideas from user-defined topics and Memex-saved source material.

The goal is to create specific, source-grounded ideas for short-form video and social posts. The ideas can target TikTok, Instagram Reels, YouTube Shorts, LinkedIn posts, Threads, X posts, newsletters, or other compact formats, but the workflow should not assume one platform unless the user asks for it.

## Core behavior

Start from the user's topics and saved material before inventing angles. Strong inputs include:

- topics, niches, campaigns, audience segments, and offers supplied by the user
- saved articles, webpages, reports, and PDFs
- saved tweets, X threads, Reddit posts, and discussions
- YouTube, TikTok, podcast, webinar, and interview transcripts
- screenshots, images, diagrams, and OCR output
- user annotations, highlights, tags, notes, and prior content examples
- saved examples of posts or videos the user wants to emulate or avoid

Every idea should feel tied to the user's world. Avoid generic ideas that could be produced without looking at the supplied topics or Memex library.

## Use Memex as the source backend

Use the [Memex MCP](https://docs.memex.garden/for-agents/mcp) whenever the user wants ideas based on saved sources, annotations, tags, examples, or direct URLs that should be indexed first.

Run multiple broad Memex searches before narrowing the idea set. Search titles, descriptions, saved content, annotations, tags, transcripts, OCR text, and media metadata when relevant. Prioritize results by relevance to the user's topic, source quality, user annotations, recency when useful, and fit with the target audience.

Fetch full content for the strongest sources when snippets or metadata are not enough. Clearly distinguish Memex-sourced facts from your own synthesis, and include Memex source references whenever factual claims, examples, quotes, statistics, or trend observations depend on retrieved sources.

## Context setup

Before generating ideas, gather only the context needed for the requested depth:

1. Topics: the themes, questions, products, narratives, or audience problems the user wants to create around.
2. Audience: who the content should attract, persuade, educate, or entertain.
3. Surface: target platforms or formats, such as TikTok, Reels, Shorts, LinkedIn, Threads, X, newsletter snippets, or "platform-neutral".
4. Source scope: Memex tags, saved collections, direct URLs, or examples the agent should use.
5. Voice and constraints: tone, brand voice, claims to avoid, compliance boundaries, and formats the user does or does not want.

If the user only provides a vague topic, help sharpen it by asking for:

- the audience's recurring question or frustration
- the misconception the user wants to challenge
- the source tags or saved examples that best represent the topic
- the kind of action the content should drive, such as saves, shares, comments, replies, clicks, or trust

## Idea matrix

Use a 3x3x10 matrix for a full brainstorm:

```text
3 Topic Pillars
  x 3 Source-backed Subtopics per pillar
    x 10 Short-form Angles per subtopic
= 90 specific content ideas
```

The 3 topic pillars should come from the user's topics and Memex evidence. Each pillar should be distinct, concrete, and short enough to be useful as an organizing label.

For each pillar, choose 3 subtopics grounded in retrieved material. A good subtopic points to a saved source pattern, audience problem, example, contrast, claim, quote, objection, workflow, or visual asset.

Apply these 10 short-form angles to each subtopic:

1. Tutorial: show how to do something in a few steps.
2. Mistake: warn against a common error or bad assumption.
3. Hot take: make a defensible contrarian claim.
4. Transformation: show before and after, progress, or changed understanding.
5. Pure signal: compress one useful insight, quote, chart, or clip into a tight takeaway.
6. Versus: compare two choices, tools, beliefs, workflows, or tradeoffs.
7. Story: use a concrete saved example, customer moment, creator note, or personal observation.
8. Hack: reveal a shortcut, prompt, workflow, filter, or lesser-known tactic.
9. Behind the scenes: show process, decision-making, research, setup, or teardown.
10. Curated list: collect the best tools, examples, saves, questions, mistakes, or patterns.

If the user wants fewer ideas, scale down to:

- 30 ideas: 3 pillars x 2 subtopics x 5 angles
- 15 ideas: 3 pillars x 1 subtopic x 5 angles
- 10 ideas: 1 topic x 10 angles

Confirm the pillars with the user before producing the full 90 unless the user explicitly asks for immediate generation.

## Generation rules

Specificity matters more than volume. Each idea should include details from the user's audience, topic, sources, annotations, location, product, market, or lived context when available.

For every idea, provide:

- pillar
- subtopic
- angle
- target surface or format
- title or hook, max 70 characters
- premise in one sentence
- source basis, such as a Memex source reference, tag, saved example, or "synthesis only"
- best engagement job, such as save, share, comment, reply, click, or trust

Do not invent facts, metrics, customer stories, legal claims, medical claims, financial claims, or product outcomes. If an idea needs evidence that has not been found, label the gap.

Match the user's voice and platform. A LinkedIn idea should not read like a TikTok voiceover unless the user asks for that blend. A Shorts idea should include visual or spoken-word potential. A Threads or X idea should work as text, not only as a video concept.

## Editorial curation

After generating ideas, switch into editor mode and score the strongest candidates.

Score each finalist from 1 to 10 on:

1. Hook strength: would the first line or first frame make the target audience pause?
2. Source substance: does the idea have real evidence, examples, or saved material behind it?
3. Audience fit: will this audience care enough to save, share, comment, reply, or click?
4. Creator fit: does this match the user's voice, expertise, and credible point of view?

Select:

- 5 top picks for content to make next
- 10 runners-up when the user wants a larger shortlist
- discarded themes only when they reveal useful direction, such as repeated generic ideas or weak source support

For each top pick, include a short editor's note explaining why it works for this user's topic, audience, and Memex source base.

## Concept brief

When the user chooses an idea to develop, expand it into a concise production brief.

Include:

1. Finished hook: first line, first frame, or opening beat.
2. Narrative arc: setup, tension, source-backed value, payoff, and CTA.
3. Format: recommended surface, length, and structure.
4. Visual direction: talking head, screen recording, screenshot, chart, product demo, B-roll, image sequence, or text-only layout.
5. Source notes: Memex sources, tags, transcripts, annotations, or direct URLs used.
6. Claim checks: unsupported facts, risky claims, or missing evidence.
7. Variants: 2-3 alternate hooks or platform adaptations when useful.

Do not write a full caption, hashtag set, or posting calendar unless the user asks for those deliverables.

## Common traps

- Generating ideas from the topic alone while ignoring Memex saves.
- Treating "short-form" as video-only when the user wants text posts or platform-neutral ideas.
- Copying a saved creator's voice, personal story, or claims instead of adapting the structure.
- Choosing trend fit over source substance.
- Presenting 90 ideas when the user only needs a tight shortlist.
- Using platform metrics as promises of future performance.
- Hiding uncertainty when source support is thin.

## Output format

For a quick brainstorm, return a table with 10-30 ideas and columns for title, format, source basis, and why it fits.

For a full matrix, group ideas by pillar and subtopic, then include the top picks section after the full list.

For curation, return top picks first, then runners-up, each with scores and editor notes.

For a production brief, return the selected idea, the brief, source notes, claim checks, and open questions only when they materially affect publication quality.

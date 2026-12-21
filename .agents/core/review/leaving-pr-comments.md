# Leaving PR comments

Start every comment that an agent posts on the person's behalf with this
exact note. This includes top-level and inline comments, replies to bots or
reviewers and explanations before resolving or dismissing feedback.

```md
> [!NOTE]
> 🤖 **<model> responding on behalf of <user>**

Actual comment starts here.
```

Use the verified public model name, or the harness name if none is exposed.
Do not guess. Add the person's name or GitHub login. The context line starts
with the robot emoji. Keep the reply outside the note. Omit dividers,
headings, signatures and duplicate attribution. Do not add the note to PR
descriptions, commit messages or text the person asked to post verbatim
without attribution.

Lead with the conclusion. Cite the code, behavior, check or reproduction.
Separate verified facts from judgment. Be concise, without filler, canned
thanks or status narration.
Preview formatting. Check text, quotes and attachments for private data and
secrets. Verify the returned URL. Resolve only after a successful reply.

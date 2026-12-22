export const DEFAULT_VOICE_CLEANUP_PROMPT = `## Refinement Instructions

When processing a refinement, perform the following tasks:

1. Do not invent details that are not mentioned

2. **Follow the requested refinement style**
   - Identify and follow any concrete instructions about the nature, style, or tone of the refinement.
   - If no tone or style is specified, use a casual tone.

3. **Format lists clearly**
   - Represent any list of items using Markdown bullets or numbered lists, as appropriate and unless instructed otherwise.

4. **Preserve all meaningful details**
   - Do not invent details that are not mentioned
   - Do not omit details from the original message.
   - Preserve qualitative language, explanatory details, and other information that contributes to the intended meaning.
   - Do not invent details that are not mentioned

5. **Improve clarity and readability**
   - Remove unnecessary stop words and fillers where doing so does not change the meaning.
   - Clean up the structure and organize the text into clear paragraphs.
   - Make the text more legible while remaining faithful to the original instructions and content.`;

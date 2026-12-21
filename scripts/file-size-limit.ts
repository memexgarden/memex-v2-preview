// The size limit of a file, which the pre-commit hook and the CI check share.
// The checks count 4 bytes for each token. This is near the count of a real
// tokenizer for code and English, and needs no dependency.
export const MAX_TOKENS = 5000;
export const BYTES_PER_TOKEN = 4;
export const MAX_BYTES = MAX_TOKENS * BYTES_PER_TOKEN;
// Git looks for a NUL byte in the start of a file to find a binary file.
export const BINARY_TEST_BYTES = 8000;

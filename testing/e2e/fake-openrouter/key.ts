/**
 * An OpenRouter key that nobody owns. Only the fake OpenRouter of a test
 * backend (`fake-openrouter/`) accepts it. The launcher gives it to the
 * backend, and a scenario types it into the app to connect OpenRouter.
 */
export const FAKE_OPENROUTER_KEY = "openrouter-key-of-the-test-backends";

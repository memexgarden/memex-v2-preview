/**
 * An OpenRouter key that nobody owns. A test backend accepts it from the
 * recorded key check in `captures/openrouter-key-check.json`, so a scenario
 * connects OpenRouter through the app without a real key or a live call.
 * It cannot send a message.
 */
export const RECORDED_OPENROUTER_KEY = "openrouter-key-of-the-recorded-check";

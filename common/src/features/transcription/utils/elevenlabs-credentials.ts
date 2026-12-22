export function maskElevenLabsApiKey(value: string): string | null {
  const normalized = value.trim();
  if (!normalized) return null;
  return `••••${normalized.slice(-4)}`;
}

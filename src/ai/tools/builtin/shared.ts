export function clampText(value: string | null | undefined, maxChars: number): string {
  if (!value) return '';
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}\n…[truncated ${value.length - maxChars} chars]`;
}

export function safeJson(value: unknown, maxChars = 24_000): string {
  let text: string;
  try {
    text = JSON.stringify(value, null, 2);
  } catch {
    text = String(value);
  }
  return clampText(text, maxChars);
}

export const READ_ONLY_NOTE = 'This is a read-only tool; it did not modify any record.';

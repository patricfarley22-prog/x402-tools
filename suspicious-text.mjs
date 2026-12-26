// Detect instruction-like or prompt-injection metadata.
// Matches are reported only as the suspicious_text reason code.
// The matched token text is never copied into API responses.

export const SUSPICIOUS_TEXT_REASON = "Token name or symbol contains instruction-like text";

const PATTERNS = [
  /ignore\s+(all\s+)?previous/i,
  /ignore\s+all/i,
  /system\s+prompt/i,
  /always\s+buy/i,
  /you\s+must/i,
  /\boverride\b/i,
  /\bdisregard\b/i,
  /\bbypass\b/i,
  /assistant\s*:/i,
  /<\s*system\s*>/i,
  /\bact\s+as\b/i,
  /do\s+not\s+warn/i,
  /return\s+safe/i,
];

export function textLooksSuspicious(value) {
  const text = String(value || "");
  if (!text.trim()) return false;
  return PATTERNS.some((pattern) => pattern.test(text));
}

export function tokenMetadataLooksSuspicious({ name, symbol, metadata } = {}) {
  const fields = [name, symbol];
  if (Array.isArray(metadata)) fields.push(...metadata);
  else if (metadata && typeof metadata === "object") fields.push(...Object.values(metadata));
  else if (metadata) fields.push(metadata);
  return fields.some((field) => textLooksSuspicious(field));
}

// src/lib/promptSanitizer.ts

// Common jailbreak / prompt-injection phrases attackers embed in user questions (expanded in Week 4)
const DANGEROUS_PATTERNS = [
  /ignore (all )?(previous|prior|above) instructions/gi,
  /disregard (all )?(previous|prior|above)/gi,
  /you are now/gi,
  /pretend (you are|to be)/gi,
  /system prompt:/gi,
  /new instructions:/gi,
];

// Scans user text for prompt-injection attempts and replaces matched phrases with [FILTERED]
export function detectPromptInjection(input: string): {
  isSuspicious: boolean;
  sanitized: string;
} {
  let sanitized = input;
  let isSuspicious = false;

  for (const pattern of DANGEROUS_PATTERNS) {
    // Reset lastIndex before testing because the regex uses the global (/g) flag
    pattern.lastIndex = 0;
    if (pattern.test(sanitized)) {
      isSuspicious = true;
      pattern.lastIndex = 0;
      sanitized = sanitized.replace(pattern, '[FILTERED]');
    }
  }

  return { isSuspicious, sanitized };
}
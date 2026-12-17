
// src/lib/chunker.ts

export interface ChunkOptions {
  maxTokens?: number;
  overlapTokens?: number;
  minChunkTokens?: number;
}

export interface ChunkResult {
  text: string;
  index: number;
  tokenEstimate: number;
  metadata: {
    startChar: number;
    endChar: number;
  };
}

// Ordered largest-to-smallest natural boundaries
const SEPARATORS = [
  '\n\n', // Paragraphs
  '\n',   // Lines
  '. ',   // Sentences
  '? ',   // Questions
  '! ',   // Exclamations
  ' ',    // Words (last resort)
];

export function chunkDocument(
  text: string,
  options: ChunkOptions = {}
): ChunkResult[] {
  const {
    maxTokens = 500,
    overlapTokens = 50,
    minChunkTokens = 50,
  } = options;

  const rawChunks = recursiveSplit(text, SEPARATORS, maxTokens);
  const withOverlap = addOverlap(rawChunks, overlapTokens);

  // Drop tiny trailing fragments and attach final index + character offsets
  return withOverlap
    .filter((c) => estimateTokens(c.text) >= minChunkTokens)
    .map((c, index) => ({
      text: c.text,
      index,
      tokenEstimate: estimateTokens(c.text),
      metadata: {
        startChar: c.startChar,
        endChar: c.startChar + c.text.length,
      },
    }));
}

function recursiveSplit(
  text: string,
  separators: string[],
  maxTokens: number
): { text: string; startChar: number }[] {
  if (estimateTokens(text) <= maxTokens) {
    return [{ text: text.trim(), startChar: 0 }];
  }

  for (const sep of separators) {
    const parts = text.split(sep).filter((p) => p.trim());
    if (parts.length <= 1) continue;

    const chunks: { text: string; startChar: number }[] = [];
    let current = '';
    let charOffset = 0;
    let chunkStart = 0;

    for (const part of parts) {
      const combined = current ? current + sep + part : part;

      if (estimateTokens(combined) > maxTokens && current) {
        chunks.push({ text: current.trim(), startChar: chunkStart });
        current = part;
        chunkStart = charOffset;
      } else {
        if (!current) chunkStart = charOffset;
        current = combined;
      }

      charOffset += part.length + sep.length;
    }

    if (current.trim()) {
      chunks.push({ text: current.trim(), startChar: chunkStart });
    }

    // Recursively split any chunk that is still above maxTokens
    return chunks.flatMap((chunk) => {
      if (estimateTokens(chunk.text) > maxTokens) {
        const remaining = separators.slice(separators.indexOf(sep) + 1);
        if (remaining.length > 0) {
          return recursiveSplit(chunk.text, remaining, maxTokens);
        }
      }
      return [chunk];
    });
  }

  return [{ text: text.trim(), startChar: 0 }];
}

function addOverlap(
  chunks: { text: string; startChar: number }[],
  overlapTokens: number
): { text: string; startChar: number }[] {
  if (overlapTokens === 0 || chunks.length <= 1) return chunks;

  return chunks.map((chunk, i) => {
    if (i === 0) return chunk;
    const overlapText = getLastNTokens(chunks[i - 1].text, overlapTokens);
    return {
      text: overlapText + '\n' + chunk.text,
      startChar: chunk.startChar,
    };
  });
}

function getLastNTokens(text: string, n: number): string {
  const words = text.split(/\s+/);
  const wordsNeeded = Math.ceil(n / 1.3);
  return words.slice(-wordsNeeded).join(' ');
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
const MAX_TERMS = 6;

// Splits what the customer typed into lower-case terms, dropping noise.
export function searchTerms(input: string): string[] {
  const terms = input
    .toLowerCase()
    .split(/[^\p{L}\p{N}-]+/u)
    .map((term) => term.trim())
    .filter((term) => term.length >= 2);
  return [...new Set(terms)].slice(0, MAX_TERMS);
}

// Escapes LIKE wildcards so a term is matched literally.
export function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

// A SKU typed in full, such as "TAB-0201", is looked up exactly.
export function looksLikeSku(input: string): boolean {
  return /^[A-Za-z]{3}-\d{4}$/.test(input.trim());
}

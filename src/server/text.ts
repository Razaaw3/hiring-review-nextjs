/** Unicode text helpers. They work one character at a time, so the result never depends on what is nearby. */

/** A letter or a number in any script. */
export function isAlnum(char: string): boolean {
  return /^[\p{L}\p{N}]$/u.test(char);
}

/** Letter case removed for comparing: "Straße" and "STRASSE" become the same. */
export function casefold(text: string): string {
  let folded = "";
  for (const char of text) {
    if (char <= "\x7f") folded += char.toLowerCase();
    else folded += char === "ı" ? char : char.toLowerCase().toUpperCase().toLowerCase();
  }
  return folded;
}

/** An accent or other mark that attaches to the letter before it. */
function isCombining(char: string): boolean {
  if (!/\p{M}/u.test(char)) return false;
  // U+0345 sorts after every other combining mark, so normalizing moves it behind one.
  return char === "\u0345" || !`\u0345${char}`.normalize("NFD").startsWith("\u0345");
}

/** Small letters without accents, for sorting and searching. */
export function plainText(text: string): string {
  return casefold([...text.normalize("NFKD")].filter((char) => !isCombining(char)).join(""));
}

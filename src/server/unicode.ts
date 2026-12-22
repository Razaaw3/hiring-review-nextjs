/** Text rules that hold for every alphabet. A plain \w or \b in JavaScript only knows English letters. */

export { casefold } from "@/server/text";

const WORD = String.raw`\p{L}\p{N}_`;
const TRANSLATED: Record<string, [inside: string, outside: string]> = {
  "\\w": [WORD, `[${WORD}]`],
  "\\W": ["", `[^${WORD}]`],
  "\\d": [String.raw`\p{Nd}`, String.raw`\p{Nd}`],
  "\\D": [String.raw`\P{Nd}`, String.raw`\P{Nd}`],
  "\\b": ["", `(?:(?<=[${WORD}])(?![${WORD}])|(?<![${WORD}])(?=[${WORD}]))`],
};

/** The same pattern, where \w, \d and \b know all letters and digits, and only \n ends a line. */
export function unicode(pattern: RegExp): RegExp {
  let inside = false;
  const source = pattern.source.replace(/\\?[\s\S]/g, (token) => {
    if (token === "[" && !inside) inside = true;
    else if (token === "]") inside = false;
    const translated = TRANSLATED[token];
    if (translated) {
      if (inside && !translated[0]) throw new Error(`${token} cannot be used inside brackets.`);
      return translated[inside ? 0 : 1];
    }
    if (inside) return token;
    if (token === ".") return pattern.dotAll ? token : String.raw`[^\n]`;
    if (token === "^" && pattern.multiline) return String.raw`(?<![^\n])`;
    if (token === "$" && pattern.multiline) return String.raw`(?![^\n])`;
    return token;
  });
  return new RegExp(source, `${pattern.flags.replace("m", "")}u`);
}

export function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** The words between spaces. */
export const splitWords = (text: string): string[] => text.split(/\s+/).filter(Boolean);

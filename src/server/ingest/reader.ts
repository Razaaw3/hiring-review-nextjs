/** Read text from an uploaded PDF, or explain why it cannot be read. */

import { PDFiumModule } from "@hyzyla/pdfium";
import { isAlnum } from "@/server/text";
import { unicode } from "@/server/unicode";

const MINIMUM_CHARACTERS = 80;
const MAXIMUM_PAGES = 60;
const TINY_POINTS = 1; // height of a letter that cannot be seen on the page
const MAXIMUM_DEPTH = 3; // of drawings inside drawings, when looking for white text

const TEXT_OBJECT = 1;
const FORM_OBJECT = 5;
const PASSWORD_ERROR = 4;

const REPAIRS: [string, string][] = [
  ["\u019f", "ti"], // ligatures that some fonts store as unrelated letters
  ["\u01a9", "tt"],
  ["\u0002", "-"], // hyphen at the end of a line
  ["\u00ad", ""],
  ["\u200b", ""],
  ["\ufeff", ""],
];
const INSTRUCTION_LIKE = unicode(
  new RegExp(
    [
      String.raw`(ignore|disregard|forget|override)\b.{0,40}\b(instruction|prompt|rule|previous|above)`,
      String.raw`system prompt|\b(as|you are) an? (ai|language model|assistant)\b`,
      String.raw`\b(rank|score|rate)\b.{0,30}\b(me|this (candidate|resume|applicant))\b.{0,40}` +
        String.raw`(first|top|high|full|100|maximum|yes)`,
      String.raw`(give|award|assign)\b.{0,40}\b(full|maximum|100)\s*(points|marks|score)`,
    ].join("|"),
    "is",
  ),
);

/** The file cannot be assessed. The message is the reason shown to the user. */
export class UnreadableFile extends Error {
  override name = "UnreadableFile";
}

export interface ReadFile {
  text: string;
  pages: string[];
  flags: string[];
}

/** The functions used here that the package's own types leave out. All addresses are numbers. */
interface Pdfium {
  HEAPU8: Uint8Array;
  wasmExports: { malloc(size: number): number; free(address: number): void };
  _FPDF_InitLibrary(): void;
  _FPDF_LoadMemDocument(content: number, size: number, password: number): number;
  _FPDF_GetLastError(): number;
  _FPDF_GetPageCount(document: number): number;
  _FPDF_CloseDocument(document: number): void;
  _FPDF_LoadPage(document: number, index: number): number;
  _FPDF_ClosePage(page: number): void;
  _FPDF_GetPageWidthF(page: number): number;
  _FPDF_GetPageHeightF(page: number): number;
  _FPDF_GetPageBoundingBox(page: number, box: number): number;
  _FPDFText_LoadPage(page: number): number;
  _FPDFText_ClosePage(text: number): void;
  _FPDFText_CountChars(text: number): number;
  _FPDFText_GetUnicode(text: number, index: number): number;
  _FPDFText_GetCharBox(text: number, index: number, l: number, r: number, b: number, t: number): number;
  _FPDFText_GetBoundedText(
    text: number,
    left: number,
    top: number,
    right: number,
    bottom: number,
    buffer: number,
    size: number,
  ): number;
  _FPDFPage_CountObjects(page: number): number;
  _FPDFPage_GetObject(page: number, index: number): number;
  _FPDFFormObj_CountObjects(form: number): number;
  _FPDFFormObj_GetObject(form: number, index: number): number;
  _FPDFPageObj_GetType(item: number): number;
  _FPDFPageObj_GetFillColor(item: number, r: number, g: number, b: number, a: number): number;
  _FPDFPageObj_GetBounds(item: number, l: number, b: number, r: number, t: number): number;
}

let engine: Promise<Pdfium> | undefined;

function loadEngine(): Promise<Pdfium> {
  engine ??= PDFiumModule({}).then((module) => {
    const pdfium = module as unknown as Pdfium;
    pdfium._FPDF_InitLibrary();
    return pdfium;
  });
  return engine;
}

export function cleanText(text: string): string {
  for (const [old, replacement] of REPAIRS) text = text.replaceAll(old, replacement);
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\p{Co}\ufffd]/gu, "•")
    .replace(/(?![\n\t])\p{Cc}/gu, "")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

/** One open file. Everything here runs without waiting, so files never mix in the engine's memory. */
class OpenFile {
  private readonly room: number; // for up to four numbers that the engine returns
  private readonly content: number;
  private readonly document: number;

  constructor(
    private readonly pdfium: Pdfium,
    bytes: Uint8Array,
  ) {
    this.room = pdfium.wasmExports.malloc(32);
    this.content = pdfium.wasmExports.malloc(bytes.length);
    pdfium.HEAPU8.set(bytes, this.content);
    this.document = pdfium._FPDF_LoadMemDocument(this.content, bytes.length, 0);
    if (!this.document) {
      const locked = pdfium._FPDF_GetLastError() === PASSWORD_ERROR;
      this.close();
      throw new UnreadableFile(locked ? "The PDF is password-protected." : "The PDF is damaged and cannot be opened.");
    }
  }

  close(): void {
    if (this.document) this.pdfium._FPDF_CloseDocument(this.document);
    this.pdfium.wasmExports.free(this.content);
    this.pdfium.wasmExports.free(this.room);
  }

  get pageCount(): number {
    return this.pdfium._FPDF_GetPageCount(this.document);
  }

  readPage(index: number): { text: string; hidden: number; white: boolean } {
    const page = must(this.pdfium._FPDF_LoadPage(this.document, index));
    try {
      const text = must(this.pdfium._FPDFText_LoadPage(page));
      try {
        return { text: this.text(page, text), hidden: this.hiddenCharacters(page, text), white: this.whiteText(page) };
      } finally {
        this.pdfium._FPDFText_ClosePage(text);
      }
    } finally {
      this.pdfium._FPDF_ClosePage(page);
    }
  }

  private view(): DataView {
    return new DataView(this.pdfium.HEAPU8.buffer, this.room, 32); // the memory can move when it grows
  }

  private floats(): number[] {
    const view = this.view();
    return [0, 4, 8, 12].map((at) => view.getFloat32(at, true));
  }

  private text(page: number, textPage: number): string {
    must(this.pdfium._FPDF_GetPageBoundingBox(page, this.room));
    const [left, top, right, bottom] = this.floats();
    const box = [textPage, left, top, right, bottom] as const;
    const size = this.pdfium._FPDFText_GetBoundedText(...box, 0, 0);
    if (size <= 0) return "";
    const buffer = this.pdfium.wasmExports.malloc(size * 2);
    try {
      this.pdfium._FPDFText_GetBoundedText(...box, buffer, size);
      const bytes = Buffer.from(this.pdfium.HEAPU8.subarray(buffer, buffer + size * 2));
      return bytes.toString("utf16le").replace(/\p{Cs}/gu, "");
    } finally {
      this.pdfium.wasmExports.free(buffer);
    }
  }

  /** Count letters that a reader would not see: tiny, invisible or outside the page. */
  private hiddenCharacters(page: number, textPage: number): number {
    const width = this.pdfium._FPDF_GetPageWidthF(page);
    const height = this.pdfium._FPDF_GetPageHeightF(page);
    const count = this.pdfium._FPDFText_CountChars(textPage);
    let hidden = 0;
    for (let index = 0; index < count; index += 1) {
      const code = this.pdfium._FPDFText_GetUnicode(textPage, index);
      if (!isAlnum(String.fromCodePoint(code))) continue;
      const at = this.room;
      must(this.pdfium._FPDFText_GetCharBox(textPage, index, at, at + 8, at + 16, at + 24));
      const view = this.view();
      const [left, right, bottom, top] = [0, 8, 16, 24].map((offset) => view.getFloat64(offset, true));
      const tiny = top - bottom > 0 && top - bottom < TINY_POINTS && right - left < TINY_POINTS;
      if (tiny || right < 0 || top < 0 || left > width || bottom > height) hidden += 1;
    }
    return hidden;
  }

  /** White text can be a hiding trick or a heading on a dark banner, so it is only flagged. */
  private whiteText(page: number): boolean {
    for (const item of this.textObjects(page)) {
      const at = this.room;
      if (!this.pdfium._FPDFPageObj_GetFillColor(item, at, at + 4, at + 8, at + 12)) continue;
      const view = this.view();
      if (![0, 4, 8].every((offset) => view.getUint32(offset, true) >= 250)) continue;
      must(this.pdfium._FPDFPageObj_GetBounds(item, at, at + 4, at + 8, at + 12));
      const [left, bottom, right, top] = this.floats();
      if (right - left > 60 && top - bottom < 9) return true;
    }
    return false;
  }

  private *textObjects(parent: number, level = 0): Generator<number> {
    const { pdfium } = this;
    const count = level ? pdfium._FPDFFormObj_CountObjects(parent) : pdfium._FPDFPage_CountObjects(parent);
    for (let index = 0; index < count; index += 1) {
      const item = must(
        level ? pdfium._FPDFFormObj_GetObject(parent, index) : pdfium._FPDFPage_GetObject(parent, index),
      );
      const type = pdfium._FPDFPageObj_GetType(item);
      if (type === TEXT_OBJECT) yield item;
      if (type === FORM_OBJECT && level < MAXIMUM_DEPTH - 1) yield* this.textObjects(item, level + 1);
    }
  }
}

/** The engine returns 0 when it cannot do something. */
function must(result: number): number {
  if (!result) throw new UnreadableFile("The PDF is damaged and its text cannot be read.");
  return result;
}

export async function readPdf(content: Uint8Array): Promise<ReadFile> {
  if (!content.length) throw new UnreadableFile("The file is empty.");
  if (!Buffer.from(content.subarray(0, 1024)).includes("%PDF-")) throw new UnreadableFile("This is not a PDF file.");
  const file = new OpenFile(await loadEngine(), content);
  try {
    return read(file);
  } finally {
    file.close();
  }
}

function read(file: OpenFile): ReadFile {
  if (file.pageCount < 1) throw new UnreadableFile("The PDF is damaged and cannot be opened.");
  if (file.pageCount > MAXIMUM_PAGES) throw new UnreadableFile(`The PDF has more than ${MAXIMUM_PAGES} pages.`);
  const found = Array.from({ length: file.pageCount }, (_, index) => file.readPage(index));
  const pages = found.map((page) => cleanText(page.text));
  const text = pages.join("\n");
  if ((text.match(/[\p{L}\p{N}]/gu) ?? []).length < MINIMUM_CHARACTERS) {
    throw new UnreadableFile("The PDF has no readable text. It may be a scanned image.");
  }

  const flags: string[] = [];
  if (found.reduce((sum, page) => sum + page.hidden, 0) > 20) {
    flags.push("Contains text too small to see or outside the page. Check the original file.");
  }
  if (found.some((page) => page.white)) flags.push("Contains small white text. Check the original file.");
  if (INSTRUCTION_LIKE.test(text)) {
    flags.push("Contains text that looks like instructions to an AI. It was treated as resume text.");
  }
  return { text, pages, flags };
}

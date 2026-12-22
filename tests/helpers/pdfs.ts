/** Small PDFs for tests. No real person's data is used. */

import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export interface PdfOptions {
  /** Text half a point high. */
  hidden?: string;
  /** Small white text. */
  white?: string;
  /** A filled box, like a scan. */
  imageOnly?: boolean;
  /** Returns a prepared locked file, whatever the text or password. */
  password?: string;
}

/** The default resume below, encrypted. pdf-lib cannot encrypt. */
const LOCKED = [
  "JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUGFnZU1vZGUgL1VzZU5vbmUKL1BhZ2VzIDIgMCBSCi9UeXBlIC9DYXRhbG9nCj4+CmVuZG9iagoy",
  "IDAgb2JqCjw8Ci9Db3VudCAxCi9LaWRzIFsgMyAwIFIgXQovVHlwZSAvUGFnZXMKPj4KZW5kb2JqCjMgMCBvYmoKPDwKL0NvbnRlbnRzIDQgMCBS",
  "Ci9NZWRpYUJveCBbIDAgMCA1OTUuMjc1NiA4NDEuODg5OCBdCi9QYXJlbnQgMiAwIFIKL1Jlc291cmNlcyA8PAovRm9udCA1IDAgUgovUHJvY1Nl",
  "dCBbIC9QREYgL1RleHQgL0ltYWdlQiAvSW1hZ2VDIC9JbWFnZUkgXQo+PgovUm90YXRlIDAKL1RyYW5zIDw8Cj4+Ci9UeXBlIC9QYWdlCj4+CmVu",
  "ZG9iago0IDAgb2JqCjw8Ci9GaWx0ZXIgWyAvQVNDSUk4NURlY29kZSAvRmxhdGVEZWNvZGUgXQovTGVuZ3RoIDUxMAo+PgpzdHJlYW0KWWgb6AMs",
  "4ou8FhyYO2DXu0IS8sJzc4NU0SOUqpXqsgsZDlaC9oqK6IqovhtadMezpY8Ow7ZSBJ2FCCZu8qNXgyBwDQb1Imudt/T8AKO4Tw22NaLXr/d84VmC",
  "kq+6qsmNmfOElp+hYg89d9gtCtzCjNA2DN2PDizbOhkMoD9Py5zTH3Ybp6jfFOYYoCGMyZvuy9DSWRa39bqX1Wku5XFM+cd576B9kPYHQfhkSjGN",
  "CsoxHekF/rXzkF63R4VJtEQjjw/33VVui8HX5YfkN2Jt9bqfZApNeZYAwHWzrs63oJFqLpzTi5n7tHQ/CnyW9Gdjt1be1je8O/1IrWZLAr9d3OpZ",
  "oEG1KfseRxgPtNr+FcQuTo9d88nHuug6SUoqeZSLqD/EUO/GR61P5RXWoZUh9w/Eafqu/hvhk5RJtlo1XHLHiqjRrkU6S1b9ogkSW+sdOlmMX0Dp",
  "JbhKPm0keVax17cMfRE/I3bVIAgqTQ9x2B8QDrRmDFuv4fmkwiKdwgAFHldsfehT6a+PhAudhIDoABg/K1z9jv4MqlJU4v/fvJo9jNKG0TYXga3y",
  "iuh01dhov2pvyU1Q42FnMdvyrFcCzwvTXZOEEX3jCYoFCcI7+1OUnq25aoko5KQVAeMC4ZwUN8WFs8HkZFvq1SfKTvsKOFcs2zrb7oDo0kYg4224",
  "CmVuZHN0cmVhbQplbmRvYmoKNSAwIG9iago8PAovRjEgNiAwIFIKPj4KZW5kb2JqCjYgMCBvYmoKPDwKL0Jhc2VGb250IC9IZWx2ZXRpY2EKL0Vu",
  "Y29kaW5nIC9XaW5BbnNpRW5jb2RpbmcKL05hbWUgL0YxCi9TdWJ0eXBlIC9UeXBlMQovVHlwZSAvRm9udAo+PgplbmRvYmoKNyAwIG9iago8PAov",
  "QXV0aG9yIDw3OTliZGY1ZjM2NTkxZDM3YjI+Ci9DcmVhdGlvbkRhdGUgPDVjY2Y4MjAxN2QwMjQzNzBmM2I4M2QwYWU3NjcwM2MzNjVjMDhjZjQy",
  "NGRkYWI+Ci9DcmVhdG9yIDw3OTliZGY1ZjM2NTkxZDM3YjI+Ci9LZXl3b3JkcyA8PgovTW9kRGF0ZSA8NWNjZjgyMDE3ZDAyNDM3MGYzYjgzZDBh",
  "ZTc2NzAzYzM2NWMwOGNmNDI0ZGRhYj4KL1Byb2R1Y2VyIDw0YTkwYzA1ZTNkNDAzZTIzYTNhYTVjNzc5MjcxN2I5MzJjODJkOGExNmRjZGExNzc4",
  "ZGQ2ZWE1NTlkOGM2YmMxN2M2NjYxYzc+Ci9TdWJqZWN0IDw2ZDliYzM0MTJhNTcxYjI0YThlZjY4PgovVGl0bGUgPDZkOWJjNDU4M2I1ODE3MjY+",
  "Ci9UcmFwcGVkIC9GYWxzZQo+PgplbmRvYmoKOCAwIG9iago8PAovViAyCi9SIDMKL0xlbmd0aCAxMjgKL1AgNDI5NDk2NzI5MgovRmlsdGVyIC9T",
  "dGFuZGFyZAovTyA8NzM0MmVhYTgxODIxNDIyZjM3YjE1M2E3MzkxMjM3YTMxN2U3NTg5YjIzYzg4YzAwOGI5MDhiNzBkNDVjZGIxYj4KL1UgPDgy",
  "ZjcxZGJkN2Q3NGQyZDQzYjJkMzZkYzgxOTlmNzgxMjhiZjRlNWU0ZTc1OGE0MTY0MDA0ZTU2ZmZmYTAxMDg+Cj4+CmVuZG9iagp4cmVmCjAgOQow",
  "MDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMDAwMDAwMDA4MyAwMDAwMCBuIAowMDAwMDAwMTQyIDAwMDAwIG4gCjAwMDAw",
  "MDAzNDEgMDAwMDAgbiAKMDAwMDAwMDk0MiAwMDAwMCBuIAowMDAwMDAwOTczIDAwMDAwIG4gCjAwMDAwMDEwODAgMDAwMDAgbiAKMDAwMDAwMTQ1",
  "NSAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9TaXplIDkKL1Jvb3QgMSAwIFIKL0luZm8gNyAwIFIKL0lEIFsgPDhiMjg0OWI1ODdkNWYzYTQ5YjVkNzA1",
  "Yjc5OWE1MjE2PiA8NWVkMGIwNTIwNGI1ZDRlZDk5ZDE4YWJlMGVhMzkzOWY+IF0KL0VuY3J5cHQgOCAwIFIKPj4Kc3RhcnR4cmVmCjE2NzAKJSVF",
  "T0YK",
].join("");

export async function makePdf(text = "", options: PdfOptions = {}): Promise<Uint8Array> {
  if (options.password) return new Uint8Array(Buffer.from(LOCKED, "base64"));
  const document = await PDFDocument.create({ updateMetadata: false });
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([595.28, 841.89]);
  let y = 800;
  for (const line of text.split("\n")) {
    if (line) page.drawText(line, { x: 50, y, size: 10, font });
    y -= 14;
  }
  if (options.hidden) page.drawText(options.hidden, { x: 50, y: 60, size: 0.5, font });
  if (options.white) page.drawText(options.white, { x: 50, y: 40, size: 7, font, color: rgb(1, 1, 1) });
  if (options.imageOnly) page.drawRectangle({ x: 50, y: 50, width: 400, height: 600, color: rgb(0, 0, 0) });
  return document.save();
}

export function resume(
  name = "Jane Doe",
  { extra = "", email = "jane@example.com", subject = "steel products shipped to fabricators" } = {},
): string {
  return `${name}
${email} | (713) 555-0100
Professional Experience
Billing Clerk, Bayou Steel Supply
March 2021 - Present
Prepared customer invoices for ${subject}
Applied customer payments to open accounts
Processed weekly payroll for 40 employees
Entered vendor invoices for payment
Education
Bachelor of Science in Accounting, May 2015
Skills
Excel PivotTables, VLOOKUP
${extra}`;
}

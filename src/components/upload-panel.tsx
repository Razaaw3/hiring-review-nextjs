"use client";
// The place to drop or choose PDFs.
import { useRef, useState } from "react";
import type { ChangeEvent, DragEvent } from "react";
import { api } from "@/client/api";
import { plural } from "@/client/format";
import { Icon } from "@/components/ui";

const UPLOAD_AT_ONCE = 8;

interface Uploaded {
  filename: string;
  result: string;
  duplicate_of?: string | null;
}

/** Sends the files a few at a time. `report` is told how far it is, and at the end what was added. */
export async function uploadFiles(files: File[], report: (text: string) => void) {
  const results: Uploaded[] = [];
  for (let i = 0; i < files.length; i += UPLOAD_AT_ONCE) {
    const form = new FormData();
    files.slice(i, i + UPLOAD_AT_ONCE).forEach((f) => form.append("files", f));
    report(`Uploading ${Math.min(i + UPLOAD_AT_ONCE, files.length)} of ${files.length}…`);
    results.push(...(await api<Uploaded[]>("files", { method: "POST", body: form })));
  }
  const copies = results.filter((r) => r.result === "duplicate");
  const same = copies.map((c) => `${c.filename} (same as ${c.duplicate_of})`).join(", ");
  report(`${plural(results.length - copies.length, "resume")} added.${same && ` Already uploaded: ${same}.`}`);
}

export function UploadPanel({
  empty,
  message,
  upload,
}: {
  empty: boolean;
  message: string;
  upload: (files: File[]) => Promise<void>;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  function send(files: File[]) {
    if (files.length) void upload(files);
  }
  function choose(event: ChangeEvent<HTMLInputElement>) {
    send([...(event.target.files ?? [])]);
    event.target.value = ""; // so the same file can be chosen again
  }
  function drop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    send([...event.dataTransfer.files]);
  }

  return (
    <section
      className={`panel drop ${empty ? "empty" : "row spread"}${over ? " over" : ""}`}
      onDrop={drop}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
    >
      {empty && <Icon name="upload" />}
      <div>
        <h2>{empty ? "Drop PDF resumes here" : "Add more resumes"}</h2>
        <p className="small detail">Drop PDFs here, or choose several at once.</p>
        <p className="small" role="status">
          {message}
        </p>
      </div>
      <button onClick={() => picker.current?.click()}>
        <Icon name="upload" />
        Choose resumes
      </button>
      <input ref={picker} type="file" multiple accept=".pdf,application/pdf" hidden onChange={choose} />
    </section>
  );
}

"use client";
// One row for each uploaded file, with what happened to it.
import Link from "next/link";
import { api } from "@/client/api";
import { useNotice } from "@/client/notice";
import type { FileRow } from "@/client/types";
import { useConfirmDelete } from "@/components/confirm-dialog";
import { Icon, Tag, ViewCv } from "@/components/ui";

const STATES: Record<FileRow["status"], [text: string, kind?: "yes" | "bad"]> = {
  queued: ["Waiting"],
  processing: ["Reading"],
  done: ["Assessed", "yes"],
  unreadable: ["Not assessed", "bad"],
  failed: ["Not assessed", "bad"],
};
const WARNING =
  "The resume, its score and its corrections will be erased. All saved questions and answers will be " +
  "erased too, because they can quote it. This cannot be undone.";

export function FileTable({ files, update }: { files: FileRow[]; update: () => Promise<void> }) {
  const { say, act } = useNotice();
  const { dialog, confirmDelete } = useConfirmDelete();

  const remove = (file: FileRow) =>
    act(async () => {
      if (!(await confirmDelete(`Delete ${file.filename}?`, WARNING))) return;
      await api(`files/${file.id}`, { method: "DELETE" });
      say(`${file.filename} was deleted.`);
      await update();
    });
  const retry = (file: FileRow) =>
    act(async () => {
      await api(`files/${file.id}/retry`, { method: "POST" });
      await update();
    });

  const row = (file: FileRow) => {
    const [text, kind] = STATES[file.status];
    const name = file.name ?? file.filename;
    return (
      <tr key={file.id}>
        <td className="name">
          {file.status === "done" ? (
            <Link className="quiet" href={`/candidate/${file.id}`}>
              {name}
            </Link>
          ) : (
            <strong>{name}</strong>
          )}
        </td>
        <td className="detail file">{file.filename}</td>
        <td>
          <Tag text={text} kind={kind} />
          {file.reason && <span className="small">{file.reason}</span>}
        </td>
        <td className="end">
          <div className="row">
            {file.status === "failed" && (
              <button className="link" onClick={retry(file)}>
                Try again
              </button>
            )}
            {file.viewable && <ViewCv id={file.id} name={name} kind="button icon" text="" />}
            <button
              className="icon"
              aria-label={`Delete ${file.filename}`}
              title="Delete"
              onClick={remove(file)}
              disabled={file.status === "queued" || file.status === "processing"}
            >
              <Icon name="trash" />
            </button>
          </div>
        </td>
      </tr>
    );
  };

  return (
    <>
      <div className="scroll" tabIndex={0} role="region" aria-label="Resumes table">
        <table>
          <thead>
            <tr>
              <th>Candidate</th>
              <th className="detail">File</th>
              <th>Status</th>
              <th className="end">Action</th>
            </tr>
          </thead>
          <tbody>
            {files.map(row)}
            {!files.length && (
              <tr>
                <td colSpan={4} className="nothing">
                  No resumes match. Change the search or filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {dialog}
    </>
  );
}

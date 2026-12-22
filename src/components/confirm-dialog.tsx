"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";

/** Ask before something that cannot be undone. `onClose` gets true only if the person confirms. */
export function ConfirmDialog({
  title,
  text,
  onClose,
}: {
  title: string;
  text: string;
  onClose: (sure: boolean) => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal(); // focuses Cancel, the first button
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby={id} onClose={(e) => onClose(e.currentTarget.returnValue === "yes")}>
      <form method="dialog" className="stack">
        <div className="stack close">
          <h2 id={id}>{title}</h2>
          <p className="muted">{text}</p>
        </div>
        <div className="row">
          <button value="no" className="plain">
            Cancel
          </button>
          <button value="yes" className="danger">
            Delete
          </button>
        </div>
      </form>
    </dialog>
  );
}

interface Asking {
  title: string;
  text: string;
  answer: (sure: boolean) => void;
}

/** Put `dialog` in the page, then `await confirmDelete(title, text)`. */
export function useConfirmDelete() {
  const [asking, setAsking] = useState<Asking | null>(null);
  const confirmDelete = useCallback(
    (title: string, text: string) =>
      new Promise<boolean>((resolve) => {
        setAsking({
          title,
          text,
          answer: (sure) => {
            setAsking(null);
            resolve(sure);
          },
        });
      }),
    [],
  );
  const dialog = asking && <ConfirmDialog title={asking.title} text={asking.text} onClose={asking.answer} />;
  return { dialog, confirmDelete };
}

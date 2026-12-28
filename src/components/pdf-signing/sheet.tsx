"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** A modal: slides up from the bottom on phones, centred on larger screens. */
export function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // The signature pad measures itself when it mounts, so it can't mount in a closed dialog.
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const element = dialog.current!;
    const { overflow } = document.body.style;
    element.showModal();
    document.body.style.overflow = "hidden";
    setOpen(true);
    return () => {
      document.body.style.overflow = overflow;
      element.close();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[92dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-3xl bg-surface-container-lowest p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-on-surface shadow-ambient backdrop:bg-black/50 sm:inset-0 sm:m-auto sm:h-fit sm:max-w-lg sm:rounded-3xl sm:p-7"
    >
      <div className="mb-4 flex items-center justify-between gap-4">
        <h2 className="font-headline text-lg font-bold">{title}</h2>
        <button type="button" onClick={onClose} className="px-2 py-1 text-sm font-semibold text-primary underline">
          Close
        </button>
      </div>
      {open && <div className="space-y-5">{children}</div>}
    </dialog>
  );
}

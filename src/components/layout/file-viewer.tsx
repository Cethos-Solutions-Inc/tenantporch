"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { PdfPages } from "@/components/pdf-signing/pdf-pages";
import { isInstalledApp, onOpenFile } from "@/lib/installed-app";

interface Loaded {
  file: File;
  /** Set for PDFs. */
  pdf?: ArrayBuffer;
  /** Set for pictures. */
  image?: string;
}

/**
 * Links that open one of our files in a new tab have no way back in the installed
 * app, and the new tab may not be signed in. There, show the file on top of the page.
 */
export function FileViewer() {
  const pathname = usePathname();
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => setUrl(null), [pathname]);

  useEffect(() => {
    if (!isInstalledApp()) return;
    function onClick(event: MouseEvent) {
      const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[target="_blank"]');
      if (!link || link.origin !== window.location.origin || !link.pathname.startsWith("/api/")) return;
      event.preventDefault();
      setUrl(link.href);
    }
    document.addEventListener("click", onClick, true);
    const stop = onOpenFile(setUrl);
    return () => {
      document.removeEventListener("click", onClick, true);
      stop();
    };
  }, []);

  return url ? <Viewer key={url} url={url} onClose={() => setUrl(null)} /> : null;
}

function Viewer({ url, onClose }: { url: string; onClose: () => void }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    let image: string | undefined;
    (async () => {
      try {
        const response = await fetch(url, { signal: abort.signal, cache: "no-store" });
        const type = response.headers.get("content-type")?.split(";")[0] ?? "";
        // A signed-out request ends up on the sign-in page, with status 200.
        if (response.redirected && new URL(response.url).pathname === "/login") {
          throw new Error("You've been signed out. Close this and sign in again.");
        }
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          throw new Error(body?.error ?? "This file couldn't be opened.");
        }
        const blob = await response.blob();
        const pdf = type === "application/pdf" ? await blob.arrayBuffer() : undefined;
        if (abort.signal.aborted) return;
        const named = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1];
        const file = new File([blob], named ?? `TenantPorch.${pdf ? "pdf" : (type.split("/")[1] ?? "file")}`, { type });
        if (type.startsWith("image/")) image = URL.createObjectURL(blob);
        setLoaded({ file, pdf, image });
      } catch (error) {
        if (abort.signal.aborted) return;
        setProblem(
          error instanceof TypeError ? "No connection. Close this and try again." : (error as Error).message
        );
      }
    })();
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    return () => {
      abort.abort();
      if (image) URL.revokeObjectURL(image);
      document.body.style.overflow = overflow;
    };
  }, [url]);

  const canShare = !!loaded && !!navigator.canShare?.({ files: [loaded.file] });
  const button = "min-h-11 rounded-xl px-4 text-sm font-bold";

  return (
    <div role="dialog" aria-modal="true" aria-label="File" className="fixed inset-0 z-[70] flex flex-col bg-surface">
      <header className="flex items-center justify-between gap-3 bg-surface-container-lowest px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] shadow-ambient-sm">
        <button type="button" onClick={onClose} className={`${button} bg-surface-container-high text-on-surface`}>
          Close
        </button>
        {canShare && (
          <button
            type="button"
            // Closing the share sheet without choosing anything rejects; that isn't a failure.
            onClick={() => navigator.share({ files: [loaded.file] }).catch(() => {})}
            className={`${button} bg-primary text-on-primary`}
          >
            Share, save or print
          </button>
        )}
      </header>
      <div className="flex-1 overflow-auto overscroll-contain p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        {problem ? (
          <p role="alert" className="p-6 text-sm text-error">
            {problem}
          </p>
        ) : !loaded ? (
          <p className="p-6 text-sm text-on-surface-variant">Opening…</p>
        ) : loaded.pdf ? (
          <PdfPages data={loaded.pdf} />
        ) : loaded.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={loaded.image} alt="" className="mx-auto h-auto max-w-full" />
        ) : (
          <p className="p-6 text-sm text-on-surface-variant">
            {canShare
              ? "This kind of file can't be shown here. Use the button above to open it in another app."
              : "This kind of file can't be shown here. Open TenantPorch on a computer to see it."}
          </p>
        )}
      </div>
    </div>
  );
}

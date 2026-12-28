"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

interface PdfPage {
  getViewport(options: { scale: number }): { width: number; height: number };
  render(options: { canvasContext: CanvasRenderingContext2D; viewport: unknown }): {
    promise: Promise<void>;
    cancel(): void;
  };
}
interface PdfFile {
  numPages: number;
  getPage(number: number): Promise<PdfPage>;
}
interface PdfTask {
  promise: Promise<PdfFile>;
  destroy(): Promise<void>;
}

async function openPdf(data: ArrayBuffer): Promise<PdfTask> {
  // Served from /pdfjs by scripts/copy-pdfjs.mjs, outside the webpack bundle.
  const url = "/pdfjs/pdf.min.mjs";
  const pdfjs = await import(/* webpackIgnore: true */ url);
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
  return pdfjs.getDocument({ data: data.slice(0), isEvalSupported: false });
}

/** Shows every page of a PDF. `overlay` draws on top of a page (numbered from 0). */
export function PdfPages({
  data,
  overlay,
  onReady,
}: {
  data: ArrayBuffer;
  overlay?: (page: number) => ReactNode;
  onReady?: (pageCount: number) => void;
}) {
  const [pages, setPages] = useState<PdfPage[]>([]);
  const [failed, setFailed] = useState(false);
  const ready = useRef(onReady);
  ready.current = onReady;

  useEffect(() => {
    let task: PdfTask | undefined;
    let stopped = false;
    setPages([]);
    setFailed(false);
    (async () => {
      try {
        task = await openPdf(data);
        const file = await task.promise;
        const all = await Promise.all(
          Array.from({ length: file.numPages }, (_, i) => file.getPage(i + 1))
        );
        if (stopped) return;
        setPages(all);
        ready.current?.(all.length);
      } catch (error) {
        console.error("PDF preview failed", error);
        if (!stopped) setFailed(true);
      }
    })();
    return () => {
      stopped = true;
      task?.destroy();
    };
  }, [data]);

  if (failed) {
    return (
      <p className="p-6 text-sm text-error">
        This PDF can&apos;t be shown here. Try a current version of Chrome, Edge, Safari or Firefox.
      </p>
    );
  }
  if (!pages.length) {
    return <p className="p-6 text-sm text-on-surface-variant">Loading the document…</p>;
  }
  return (
    <div className="space-y-4">
      {pages.map((page, i) => (
        <PageCanvas key={i} page={page} label={`Page ${i + 1} of ${pages.length}`}>
          {overlay?.(i)}
        </PageCanvas>
      ))}
    </div>
  );
}

function PageCanvas({ page, label, children }: { page: PdfPage; label: string; children?: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    const viewport = page.getViewport({ scale: 1400 / page.getViewport({ scale: 1 }).width });
    element.width = viewport.width;
    element.height = viewport.height;
    const task = page.render({ canvasContext: context, viewport });
    task.promise.catch(() => {}); // cancelled when the page is removed
    return () => task.cancel();
  }, [page]);

  return (
    <figure>
      <div className="relative bg-white shadow-ambient-sm" style={{ border: "1px solid #d5d6dc" }}>
        <canvas ref={canvas} className="block w-full h-auto" role="img" aria-label={label} />
        {children}
      </div>
      <figcaption className="pt-1 text-center text-xs text-on-surface-variant">{label}</figcaption>
    </figure>
  );
}

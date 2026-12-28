import { useCallback, useEffect, useRef, useState } from "react";
import type { InspectionData } from "@/lib/inspections/types";

export type SaveState = "saved" | "saving" | "failed";

/** Saves a moment after each change, one save at a time, and keeps trying when the connection drops. */
export function useAutosave(url: string, data: InspectionData) {
  const [state, setState] = useState<SaveState>("saved");
  const [problem, setProblem] = useState("");
  const latest = useRef(data);
  const saved = useRef(data);
  const running = useRef<Promise<boolean> | null>(null);
  latest.current = data;

  /** Resolves true once everything typed so far is on the server. */
  const flush = useCallback(() => {
    running.current ??= (async () => {
      // Without this pause, having nothing to save would finish before `running` is set.
      await Promise.resolve();
      try {
        while (saved.current !== latest.current) {
          setState("saving");
          const sending = latest.current;
          const response = await fetch(url, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(sending),
          });
          if (!response.ok) {
            const result = await response.json().catch(() => null);
            throw new Error(result?.error ?? "Not saved yet");
          }
          saved.current = sending;
        }
        setState("saved");
        setProblem("");
        return true;
      } catch (error) {
        setState("failed");
        setProblem(error instanceof TypeError || !(error instanceof Error) ? "No connection" : error.message);
        return false;
      } finally {
        running.current = null;
      }
    })();
    return running.current;
  }, [url]);

  useEffect(() => {
    if (saved.current === data) return;
    setState("saving");
    const timer = setTimeout(flush, 700);
    return () => clearTimeout(timer);
  }, [data, flush]);

  useEffect(() => {
    if (state !== "failed") return;
    const timer = setInterval(flush, 4000);
    return () => clearInterval(timer);
  }, [state, flush]);

  useEffect(() => {
    if (state === "saved") return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [state]);

  return { state, problem, flush };
}

"use client";

import { useEffect, useRef, useState } from "react";
import SignatureCanvas from "react-signature-canvas";

const FONT = "'Segoe Script', 'Snell Roundhand', 'Brush Script MT', 'Dancing Script', cursive";

/** Draws the text in ink on a transparent picture, cropped to the writing. */
function typedImage(text: string) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d")!;
  const font = `italic 72px ${FONT}`;
  context.font = font;
  canvas.width = Math.min(1600, Math.ceil(context.measureText(text).width) + 48);
  canvas.height = 120;
  context.font = font;
  context.fillStyle = "#14213d";
  context.textBaseline = "middle";
  context.fillText(text, 20, 62, canvas.width - 40);
  return canvas.toDataURL("image/png");
}

/**
 * The drawing without its empty margins. The library's getTrimmedCanvas breaks
 * under Next's bundler ("not a function").
 */
function drawnImage(source: HTMLCanvasElement) {
  const { width, height } = source;
  const { data } = source.getContext("2d")!.getImageData(0, 0, width, height);
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!data[(y * width + x) * 4 + 3]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) return null;
  const canvas = document.createElement("canvas");
  canvas.width = right - left + 1;
  canvas.height = bottom - top + 1;
  canvas.getContext("2d")!.drawImage(source, -left, -top);
  return canvas.toDataURL("image/png");
}

export function SignatureInput({
  label,
  typed,
  onChange,
}: {
  label: string;
  /** Text used when the signer types instead of draws. */
  typed: string;
  onChange: (image: string | null) => void;
}) {
  const [mode, setMode] = useState<"draw" | "type">("draw");
  const pad = useRef<SignatureCanvas>(null);
  const change = useRef(onChange);
  change.current = onChange;

  useEffect(() => {
    if (mode === "type") change.current(typed.trim() ? typedImage(typed.trim()) : null);
  }, [mode, typed]);

  function clear() {
    pad.current?.clear();
    onChange(null);
  }

  return (
    <fieldset className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <legend className="float-left text-sm font-semibold text-on-surface">{label}</legend>
        <div className="flex gap-1 rounded-xl bg-surface-container-high p-1">
          {(["draw", "type"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={mode === option}
              onClick={() => {
                setMode(option);
                onChange(null);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                mode === option ? "bg-primary text-on-primary" : "text-on-surface-variant"
              }`}
            >
              {option === "draw" ? "Draw" : "Type"}
            </button>
          ))}
        </div>
      </div>
      {mode === "draw" ? (
        <div className="relative rounded-xl bg-white" style={{ border: "2px dashed #c5c6cf" }}>
          <SignatureCanvas
            ref={pad}
            penColor="#14213d"
            // Phones fire a resize when the address bar hides, which would erase the drawing.
            clearOnResize={false}
            canvasProps={{ className: "block w-full h-36", "aria-label": `${label} drawing area` }}
            onEnd={() => onChange(drawnImage(pad.current!.getCanvas()))}
          />
          <button
            type="button"
            onClick={clear}
            className="absolute right-3 top-2 text-xs font-semibold text-primary underline"
          >
            Clear
          </button>
        </div>
      ) : (
        <div
          className="flex h-36 items-center justify-center overflow-hidden rounded-xl bg-white px-4 text-4xl italic"
          style={{ border: "1px solid #c5c6cf", color: "#14213d", fontFamily: FONT }}
        >
          {typed || "Enter your name above"}
        </div>
      )}
    </fieldset>
  );
}

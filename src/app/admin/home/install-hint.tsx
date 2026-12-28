"use client";

import { useEffect, useState } from "react";
import { isInstalledApp } from "@/lib/installed-app";

const HOME = "tenantporch.com";

/** Shown on iPhones until TenantPorch is opened from a home screen icon for its own address. */
export function InstallHint() {
  const [hint, setHint] = useState<"install" | "move" | null>(null);
  useEffect(() => {
    if (!/iPhone/.test(navigator.userAgent)) return;
    if (window.location.hostname.endsWith(".vercel.app")) setHint("move");
    else if (!isInstalledApp()) setHint("install");
  }, []);
  if (!hint) return null;
  return (
    <div className="rounded-2xl bg-secondary-fixed/40 p-5 text-sm text-on-surface">
      <p className="font-bold">
        {hint === "move" ? `TenantPorch is now at ${HOME}` : "Put TenantPorch on your home screen"}
      </p>
      <p className="mt-1">
        {hint === "move" && `Delete this icon if you have one, then open ${HOME} in Safari. `}
        In Safari, tap Share (it may be under the ••• button), then &quot;Add to Home Screen&quot;, then Add. Open it
        from the new icon and sign in once more.
      </p>
    </div>
  );
}

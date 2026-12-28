/** True when TenantPorch runs from the home screen, without the browser's own buttons. */
export const isInstalledApp = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as { standalone?: boolean }).standalone === true;

const OPEN_FILE = "tenantporch:open-file";

/** Opens one of our own files in the FileViewer. Only useful in the installed app. */
export const openInViewer = (url: string) =>
  window.dispatchEvent(new CustomEvent<string>(OPEN_FILE, { detail: url }));

export function onOpenFile(open: (url: string) => void) {
  const listener = (event: Event) => open((event as CustomEvent<string>).detail);
  window.addEventListener(OPEN_FILE, listener);
  return () => window.removeEventListener(OPEN_FILE, listener);
}

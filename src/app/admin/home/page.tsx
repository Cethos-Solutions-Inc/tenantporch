import Link from "next/link";
import { adminNav } from "@/components/layout/admin-nav";
import { InstallHint } from "./install-hint";

const actions = [
  { label: "Record a payment", href: "/admin/payments/new", icon: "payments" },
  { label: "Add a utility bill", href: "/admin/utilities/new", icon: "bolt" },
  { label: "Text a tenant", href: "/admin/texts", icon: "sms" },
  { label: "Log a repair", href: "/admin/maintenance/new", icon: "handyman" },
  { label: "Upload a document", href: "/admin/documents/upload", icon: "upload_file" },
  { label: "Sign a PDF", href: "/admin/signing", icon: "draw" },
];
const shown = new Set(["/admin/inspections", ...actions.map((action) => action.href)]);
const pages = adminNav.filter((item) => !shown.has(item.href));

/** The start page of the installed app: every page is one tap away. */
export default function AdminHomePage() {
  return (
    <section className="mx-auto max-w-xl space-y-6">
      <h1 className="font-headline text-2xl font-extrabold text-primary">What do you need to do?</h1>
      <InstallHint />
      <Link
        href="/admin/inspections"
        className="flex items-center gap-4 rounded-2xl bg-primary p-5 text-on-primary shadow-ambient-sm"
      >
        <span aria-hidden className="material-symbols-outlined text-3xl">
          fact_check
        </span>
        <span>
          <span className="block font-headline text-lg font-bold">Inspection report</span>
          <span className="block text-sm opacity-80">Start one, carry on, or open the signed PDF</span>
        </span>
      </Link>
      <div className="grid grid-cols-2 gap-3">
        {actions.map((action) => (
          <Link
            key={action.href}
            href={action.href}
            className="flex min-h-24 flex-col justify-between gap-2 rounded-2xl bg-surface-container-lowest p-4 text-sm font-bold text-on-surface shadow-ambient-sm active:bg-surface-container-high"
          >
            <span aria-hidden className="material-symbols-outlined text-secondary">
              {action.icon}
            </span>
            {action.label}
          </Link>
        ))}
      </div>
      <nav aria-label="All pages" className="overflow-hidden rounded-2xl bg-surface-container-lowest shadow-ambient-sm">
        {pages.map((page) => (
          <Link
            key={page.href}
            href={page.href}
            className="flex min-h-14 items-center gap-4 border-b border-outline-variant/20 px-5 text-sm font-semibold text-on-surface last:border-0 active:bg-surface-container-high"
          >
            <span aria-hidden className="material-symbols-outlined text-on-surface-variant">
              {page.icon}
            </span>
            {page.label}
          </Link>
        ))}
      </nav>
    </section>
  );
}

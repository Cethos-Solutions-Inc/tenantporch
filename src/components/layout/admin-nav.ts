import type { TabItem } from "./bottom-tabs";
import type { NavItem } from "./sidebar";

export const adminNav: NavItem[] = [
  { label: "Dashboard", href: "/admin/dashboard", icon: "dashboard" },
  { label: "Properties", href: "/admin/properties", icon: "domain" },
  { label: "Leases", href: "/admin/leases", icon: "description" },
  { label: "Sign a PDF", href: "/admin/signing", icon: "draw" },
  { label: "Inspections", href: "/admin/inspections", icon: "fact_check" },
  { label: "Lease Templates", href: "/admin/lease-templates", icon: "library_books" },
  { label: "Applications", href: "/admin/applications", icon: "assignment" },
  { label: "Tenants", href: "/admin/tenants", icon: "group" },
  { label: "Financials", href: "/admin/financials", icon: "payments" },
  { label: "Utilities", href: "/admin/utilities", icon: "bolt" },
  { label: "Maintenance", href: "/admin/maintenance", icon: "handyman" },
  { label: "Documents", href: "/admin/documents", icon: "description" },
  { label: "Messages", href: "/admin/messages", icon: "mail" },
  { label: "Texts & WhatsApp", href: "/admin/texts", icon: "sms" },
  { label: "Plan", href: "/admin/plan", icon: "workspace_premium" },
  { label: "Settings", href: "/admin/settings", icon: "settings" },
];

/** The phone's bottom bar. Everything else is on the Home page. */
export const adminTabs: TabItem[] = [
  { label: "Home", href: "/admin/home", icon: "home" },
  { label: "Inspections", href: "/admin/inspections", icon: "fact_check" },
  { label: "Properties", href: "/admin/properties", icon: "home_work" },
  { label: "Financials", href: "/admin/financials", icon: "account_balance_wallet" },
  { label: "Texts", href: "/admin/texts", icon: "sms" },
];

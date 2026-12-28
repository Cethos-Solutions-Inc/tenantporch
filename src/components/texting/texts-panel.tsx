"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import {
  answerText,
  identifyWhatsApp,
  saveTextSettings,
  sendCustomText,
  sendTestText,
  setTenantTexts,
} from "@/app/admin/actions/text-actions";
import type { AutomaticKind, TextableTenant, TextResult, TextSettings } from "@/lib/texting/service";
import type { Channel } from "@/lib/texting/twilio";
import type { TemplateKey, TemplateStatus } from "@/lib/texting/whatsapp";

const card = "space-y-4 rounded-2xl bg-surface-container-lowest p-6 shadow-ambient-sm";
const input = "w-full rounded-xl bg-surface-container-low px-4 py-3 text-sm font-normal";
const button = "rounded-xl bg-primary px-5 py-3 text-sm font-bold text-on-primary disabled:opacity-50";
const SOMEONE_ELSE = "other";

const AUTOMATIC: { kind: AutomaticKind; label: string; detail: string }[] = [
  {
    kind: "documents",
    label: "Documents",
    detail: "A PDF to sign, a finished signed copy, or a deposit statement.",
  },
  {
    kind: "rent",
    label: "Rent and bills",
    detail: "A reminder 3 days before rent is due, new utility bills, and payments you record.",
  },
  { kind: "updates", label: "Updates", detail: "Your portal messages and maintenance progress." },
];

/** Runs an action, says how it went, and reports whether it worked. */
function useAction() {
  const [busy, start] = useTransition();
  const run = (action: () => Promise<TextResult>, done: string, onDone?: () => void) =>
    start(async () => {
      try {
        const result = await action();
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success(done);
        onDone?.();
      } catch {
        toast.error("Something went wrong. Please try again.");
      }
    });
  return { busy, run };
}

export function TextsPanel({
  problems,
  settings,
  tenants,
  templates,
}: {
  problems: string[];
  settings: TextSettings;
  tenants: TextableTenant[];
  templates: TemplateStatus[] | null;
}) {
  const ready = problems.length === 0;
  return (
    <>
      <TestText problems={problems} />
      {ready && <WhatsAppStatus templates={templates} />}
      <AutomaticTexts settings={settings} />
      <div className={card}>
        <div>
          <h2 className="font-bold text-on-surface">Who gets messages</h2>
          <p className="text-sm text-on-surface-variant">
            Turn these on only for tenants who agreed to them. With both on, WhatsApp is used and a text is sent only
            if WhatsApp refuses the message. They can reply STOP at any time.
          </p>
        </div>
        {tenants.length === 0 && (
          <p className="text-sm text-on-surface-variant">
            Tenants appear here once they are on a current or upcoming lease.
          </p>
        )}
        {tenants.map((tenant) => (
          <TenantRow key={`${tenant.id}-${tenant.phone}-${tenant.on}-${tenant.whatsapp}`} tenant={tenant} />
        ))}
      </div>
      <CustomText ready={ready} tenants={tenants.filter((tenant) => (tenant.on || tenant.whatsapp) && tenant.phone)} />
    </>
  );
}

function TestText({ problems }: { problems: string[] }) {
  const ready = problems.length === 0;
  const { busy, run } = useAction();
  const [phone, setPhone] = useState("");
  return (
    <div className={card}>
      <h2 className="font-bold text-on-surface">{ready ? "Twilio is set up" : "Twilio isn't set up yet"}</h2>
      {ready ? (
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-56 flex-1 text-sm font-semibold">
            Your mobile number
            <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={`mt-1 ${input}`} />
          </label>
          <button
            type="button"
            className={button}
            disabled={busy || !phone.trim()}
            onClick={() => run(() => sendTestText(phone, "sms"), "Test text sent")}
          >
            Send me a test
          </button>
          <button
            type="button"
            className={button}
            disabled={busy || !phone.trim()}
            onClick={() => run(() => sendTestText(phone, "whatsapp"), "WhatsApp test sent")}
          >
            Test WhatsApp
          </button>
        </div>
      ) : (
        <div className="text-sm text-on-surface-variant">
          <p>No texts can go out until this is fixed in the app&apos;s Vercel settings:</p>
          <ul className="list-disc pl-5">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

const TEMPLATE_LABELS: Record<TemplateKey, string> = {
  rent: "Rent reminders",
  maintenance: "Maintenance progress",
  update: "Everything else, including your own messages",
};

const TEMPLATE_STATUSES: Record<string, string> = {
  approved: "Approved",
  pending: "Waiting for WhatsApp",
  received: "Waiting for WhatsApp",
  rejected: "Refused by WhatsApp",
  paused: "Paused by WhatsApp",
  disabled: "Switched off by WhatsApp",
};

function WhatsAppStatus({ templates }: { templates: TemplateStatus[] | null }) {
  return (
    <div className={card}>
      <div>
        <h2 className="font-bold text-on-surface">WhatsApp</h2>
        <p className="text-sm text-on-surface-variant">
          You can write anything within 24 hours of someone&apos;s last WhatsApp message. Outside that, WhatsApp must
          have approved the kind of message first. Tenants can report something that needs fixing by sending REPAIR.
        </p>
      </div>
      {templates ? (
        <ul className="space-y-1 text-sm">
          {templates.map(({ key, status, reason }) => (
            <li key={key} className="flex flex-wrap justify-between gap-2">
              <span className="font-semibold text-on-surface">{TEMPLATE_LABELS[key]}</span>
              <span className={status === "rejected" ? "text-error" : "text-on-surface-variant"}>
                {TEMPLATE_STATUSES[status] ?? "Not sent for approval"}
                {reason && `: ${reason}`}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-error">WhatsApp&apos;s approvals can&apos;t be read right now.</p>
      )}
    </div>
  );
}

function AutomaticTexts({ settings }: { settings: TextSettings }) {
  const { busy, run } = useAction();
  return (
    <div className={card}>
      <h2 className="font-bold text-on-surface">What gets sent automatically</h2>
      {AUTOMATIC.map(({ kind, label, detail }) => (
        <label key={kind} className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-1 h-4 w-4"
            checked={settings[kind]}
            disabled={busy}
            onChange={(e) => {
              const next = { ...settings, [kind]: e.target.checked };
              run(() => saveTextSettings(next), "Saved");
            }}
          />
          <span>
            <span className="block font-semibold text-on-surface">{label}</span>
            <span className="text-on-surface-variant">{detail}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

function TenantRow({ tenant }: { tenant: TextableTenant }) {
  const { busy, run } = useAction();
  const [phone, setPhone] = useState(tenant.phone ?? "");
  const save = (channel: Channel, on: boolean) =>
    run(
      () => setTenantTexts(tenant.id, phone, channel, on),
      on ? `${channel === "whatsapp" ? "WhatsApp is" : "Texts are"} on for ${tenant.name}` : "Saved"
    );
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span className="min-w-40 flex-1 font-semibold text-on-surface">{tenant.name}</span>
      <input
        type="tel"
        aria-label={`Mobile number for ${tenant.name}`}
        placeholder="Mobile number"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        className={`${input} sm:w-48`}
      />
      {(tenant.on || tenant.whatsapp) && phone !== (tenant.phone ?? "") && (
        <button type="button" disabled={busy} onClick={() => save(tenant.whatsapp ? "whatsapp" : "sms", true)} className="font-semibold text-primary underline">
          Save number
        </button>
      )}
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          className="h-4 w-4"
          checked={tenant.on}
          disabled={busy || tenant.stopped.includes("sms")}
          onChange={(e) => save("sms", e.target.checked)}
        />
        Texts on
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          className="h-4 w-4"
          checked={tenant.whatsapp}
          disabled={busy || tenant.stopped.includes("whatsapp")}
          onChange={(e) => save("whatsapp", e.target.checked)}
        />
        WhatsApp on
      </label>
      {tenant.stopped.length > 0 && (
        <p className="w-full text-on-surface-variant">
          They replied STOP {tenant.stopped.map((channel) => (channel === "sms" ? "to a text" : "on WhatsApp")).join(" and ")},
          and can send START the same way to turn it back on.
        </p>
      )}
    </div>
  );
}

function CustomText({ ready, tenants }: { ready: boolean; tenants: TextableTenant[] }) {
  const { busy, run } = useAction();
  const [to, setTo] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [body, setBody] = useState("");
  const other = to === SOMEONE_ELSE;
  const complete = body.trim() && (other ? name.trim() && phone.trim() && agreed : to);

  return (
    <div className={card}>
      <h2 className="font-bold text-on-surface">Send a message</h2>
      <label className="block text-sm font-semibold">
        To
        <select value={to} onChange={(e) => setTo(e.target.value)} className={`mt-1 ${input}`}>
          <option value="">Choose who to message</option>
          {tenants.map((tenant) => (
            <option key={tenant.id} value={tenant.id}>
              {tenant.name} ({tenant.whatsapp ? "WhatsApp" : "text"})
            </option>
          ))}
          <option value={SOMEONE_ELSE}>Someone not in the portal (text)</option>
        </select>
      </label>
      {other && (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-semibold">
            Name
            <input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} className={`mt-1 ${input}`} />
          </label>
          <label className="text-sm font-semibold">
            Mobile number
            <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={`mt-1 ${input}`} />
          </label>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="h-4 w-4" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            They agreed to get texts from me
          </label>
        </div>
      )}
      <label className="block text-sm font-semibold">
        Message
        <textarea
          value={body}
          maxLength={480}
          rows={3}
          onChange={(e) => setBody(e.target.value)}
          className={`mt-1 ${input}`}
        />
      </label>
      <p className="text-sm text-on-surface-variant">
        Your name goes at the start. Texts and first WhatsApp messages also say how to opt out.
      </p>
      <button
        type="button"
        className={button}
        disabled={busy || !ready || !complete}
        onClick={() =>
          run(
            () =>
              sendCustomText({ body, to: other ? { name, phone, agreed: true } : { tenantId: to } }),
            "Message sent",
            () => setBody("")
          )
        }
      >
        Send message
      </button>
    </div>
  );
}

/** Asks who is writing when WhatsApp hides their number. */
export function WhoIsThis({
  replyId,
  tenantId,
  tenants,
}: {
  replyId: string;
  tenantId: string | null;
  tenants: { id: string; name: string }[];
}) {
  const { busy, run } = useAction();
  return (
    <label className="block text-on-surface-variant">
      WhatsApp hides this person&apos;s number. Pick a tenant only if you&apos;re sure it&apos;s them, because they can
      then report repairs from this chat.
      <select
        value={tenantId ?? ""}
        disabled={busy}
        onChange={(e) => run(() => identifyWhatsApp(replyId, e.target.value || null), "Saved")}
        className="mt-1 w-full rounded-xl bg-surface-container-lowest px-4 py-3 text-sm"
      >
        <option value="">Not a tenant, or not sure</option>
        {tenants.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function AnswerText({ replyId, name }: { replyId: string; name: string }) {
  const { busy, run } = useAction();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  if (!open) {
    return (
      <button type="button" className="font-semibold text-primary underline" onClick={() => setOpen(true)}>
        Reply
      </button>
    );
  }
  const done = () => {
    setBody("");
    setOpen(false);
  };
  return (
    <div className="space-y-2">
      <textarea
        aria-label={`Reply to ${name}`}
        value={body}
        maxLength={480}
        rows={2}
        onChange={(e) => setBody(e.target.value)}
        className={input}
      />
      <button
        type="button"
        className={button}
        disabled={busy || !body.trim()}
        onClick={() => run(() => answerText(replyId, body), "Message sent", done)}
      >
        Send reply
      </button>
    </div>
  );
}

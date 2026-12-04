"use client";

import { useMemo, useRef, useState } from "react";
import { Loader2, UserPlus } from "lucide-react";
import { notify } from "@/components/ui/feedback";

/**
 * Быстрый ввод пришедших без записи прямо в карточке мероприятия: начали
 * печатать имя — подсказки из резидентов; нет в списке — Enter запишет
 * гостем. Телефон можно дописать через запятую: «Пётр Смирнов, +7 900 …».
 * У каждого сразу «был», места они не занимают.
 */

interface Resident { id: string; firstName: string; lastName: string | null; status: string; username: string | null }

let residentsCache: Promise<Resident[]> | null = null;
const loadResidents = () => (residentsCache ??= fetch("/api/events/residents")
  .then(r => (r.ok ? r.json() : []))
  .then((d: Resident[]) => (Array.isArray(d) ? d.filter(u => u.status !== "blocked") : []))
  .catch(() => { residentsCache = null; return []; }));

const norm = (s: string) => s.toLowerCase().replace(/ё/g, "е").trim();
const fullName = (u: Resident) => `${u.firstName} ${u.lastName ?? ""}`.trim();

/** «Пётр Смирнов, +7 900 123-45-67» → имя, фамилия, телефон */
export function parseGuest(text: string): { firstName: string; lastName: string; phone: string } {
  const phoneMatch = /(\+?[\d][\d\s()\-]{8,}\d)/.exec(text);
  const phone = phoneMatch ? phoneMatch[1].trim() : "";
  const name = (phoneMatch ? text.replace(phoneMatch[0], "") : text).replace(/[,;]+/g, " ").replace(/\s+/g, " ").trim();
  const [firstName = "", ...rest] = name.split(" ");
  return { firstName, lastName: rest.join(" "), phone };
}

export function WalkInQuick({ eventId, registrations, onSaved }: {
  eventId: string;
  registrations: Array<{ userId: string; status: string; walkIn: boolean }>;
  onSaved: () => void;
}) {
  const [text, setText] = useState("");
  const [residents, setResidents] = useState<Resident[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const byUser = useMemo(() => new Map(registrations.map(r => [r.userId, r])), [registrations]);

  const words = norm(parseGuest(text).firstName + " " + parseGuest(text).lastName).split(" ").filter(Boolean);
  const hits = words.length === 0 ? [] : residents
    .filter(u => { const n = norm(`${fullName(u)} ${u.username ?? ""}`); return words.every(w => n.includes(w)); })
    .slice(0, 6);
  const guest = parseGuest(text);
  const options = [...hits.map(u => ({ kind: "resident" as const, u })), ...(guest.firstName ? [{ kind: "guest" as const }] : [])];

  const post = async (url: string, body: unknown) => {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (!res.ok) { notify(`Не удалось добавить\n\n${data?.error ?? `HTTP ${res.status}`}`); return null; }
    return data;
  };

  const choose = async (i: number) => {
    const o = options[i];
    if (!o || busy) return;
    setBusy(true);
    try {
      if (o.kind === "resident") {
        const r = await post("/api/registrations", { eventId, userIds: [o.u.id], walkIn: true });
        if (!r) return;
        notify(r.updated?.[0] ? `${r.updated[0]}` : r.skipped?.[0] ? `${r.skipped[0].name} — ${r.skipped[0].reason}` : `${fullName(o.u)} — пришёл без записи`);
      } else {
        const r = await post(`/api/events/${eventId}/guests`, { ...guest, walkIn: true });
        if (!r) return;
        notify(r.registeredBefore ? `${guest.firstName} записывался — отмечен «был»` : `${guest.firstName} — гость, пришёл без записи`);
      }
      setText(""); setActive(0);
      onSaved();
      input.current?.focus();
    } finally { setBusy(false); }
  };

  return (
    <div className="relative w-full sm:w-auto sm:min-w-[320px]">
      <div className="flex items-center gap-1.5 rounded-lg border border-black/10 bg-white px-2 h-8 focus-within:border-black/30">
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin text-[#86868b]" /> : <UserPlus className="h-3.5 w-3.5 text-[#86868b]" />}
        <input
          ref={input}
          value={text}
          onChange={e => { setText(e.target.value); setActive(0); setOpen(true); }}
          onFocus={async () => { setOpen(true); if (!residents.length) setResidents(await loadResidents()); }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={e => {
            if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(options.length - 1, a + 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
            else if (e.key === "Enter") { e.preventDefault(); void choose(active); }
            else if (e.key === "Escape") setOpen(false);
          }}
          placeholder="Имя пришедшего — резидент или гость, можно с телефоном"
          aria-label="Добавить пришедшего без записи"
          className="flex-1 min-w-0 bg-transparent text-[12px] outline-none"
        />
      </div>
      {open && options.length > 0 && (
        <div role="listbox" className="absolute z-20 mt-1 w-full rounded-lg border border-black/10 bg-white shadow-lg overflow-hidden">
          {options.map((o, i) => (
            <button
              key={o.kind === "resident" ? o.u.id : "guest"}
              type="button" role="option" aria-selected={i === active}
              onMouseDown={e => { e.preventDefault(); void choose(i); }}
              onMouseEnter={() => setActive(i)}
              className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[12px] ${i === active ? "bg-black/[0.05]" : ""}`}
            >
              {o.kind === "resident" ? <>
                <span className="flex-1 truncate">{fullName(o.u)}{o.u.username ? <span className="text-[#86868b]"> @{o.u.username}</span> : null}</span>
                {byUser.get(o.u.id)?.status === "paid" && <span className="text-[10px] text-emerald-700">{byUser.get(o.u.id)?.walkIn ? "уже без записи" : "записывался"}</span>}
                <span className="text-[10px] text-[#86868b]">резидент</span>
              </> : <>
                <span className="flex-1 truncate">＋ Гостем: <b>{`${guest.firstName} ${guest.lastName}`.trim()}</b>{guest.phone ? `, ${guest.phone}` : ""}</span>
                <span className="text-[10px] text-[#86868b]">не из клуба</span>
              </>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import {
  Plus, Trash2, ShieldCheck, Shield, Eye, EyeOff, Copy, Check, Lock, TriangleAlert, Info,
  ChevronDown, KeyRound, UserRound, Wand2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHelp } from "@/components/ui/page-help";
import { SECTIONS, DEFAULT_SECTIONS, sectionsFor, type SectionKey } from "@/lib/section-access";
import { reviewAccounts, seenText, isIdle, SUPER_ONLY_SECTIONS, type Finding } from "@/lib/admin-review";
import { notify, ask } from "@/components/ui/feedback";
import { PageIcon } from "@/components/admin/page-icon";
import { navItemFor } from "@/components/admin/sidebar";

interface Admin {
  id: string; email: string; name: string; role: string; createdAt: string; lastSeenAt: string | null;
  canSeeAnalytics: boolean; sectionAccess: string | null; isMe?: boolean;
  staffUserId: string | null; staff: { id: string; firstName: string; lastName: string | null } | null;
}

type Role = "assistant" | "super_admin";

/** Разделы в том же порядке и с теми же группами, что в меню слева */
const GROUPS: Array<{ title: string; keys: SectionKey[] }> = [
  { title: "Работа", keys: ["dashboard", "pipeline", "tasks", "dialogs", "analytics"] },
  { title: "Клуб", keys: ["users", "club_groups", "events", "mastermind", "coffee", "broadcasts"] },
  { title: "Настройки", keys: ["knowledge", "media", "groups"] },
];
const SECTION = Object.fromEntries(SECTIONS.map(s => [s.key, s])) as Record<SectionKey, (typeof SECTIONS)[number]>;
const ALL_KEYS = SECTIONS.map(s => s.key) as SectionKey[];
const sortKeys = (keys: SectionKey[]) => ALL_KEYS.filter(k => keys.includes(k));

/** Что умеет каждая роль. Сверено с проверками на сервере */
const ROLES: Record<Role, { label: string; icon: typeof Shield; can: string[]; cannot: string[] }> = {
  super_admin: {
    label: "Супер-админ",
    icon: ShieldCheck,
    can: [
      "Все разделы, включая счета и оплаты, тарифы, сценарий бота, опросы",
      "Удаление резидентов, мероприятий, рассылок, статей, групп и медиа",
      "Настройки ботов, интеграции, резервные копии",
      "Аккаунты сотрудников и их доступы",
    ],
    cannot: [],
  },
  assistant: {
    label: "Ассистент",
    icon: Shield,
    can: [
      "Только разделы, которые вы отметите",
      "Создание и правка: резиденты, членство, мероприятия, рассылки, статьи",
      "Удаление мелочей: заявок из бота продаж, записей на мероприятия, пар кофе, документов",
      "Задачи — только свои, по привязке к сотруднику",
    ],
    cannot: [
      "Удалять резидентов, мероприятия, рассылки, статьи, группы и медиа",
      "Счета и оплаты, тарифы, сценарий бота, опросы",
      "Настройки ботов, интеграции, администраторы",
    ],
  },
};

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join("") || "?";
const staffName = (a: Admin) => a.staff ? `${a.staff.firstName} ${a.staff.lastName ?? ""}`.trim() : "";

function makePassword() {
  // Без похожих символов (l/1/I, O/0): пароль часто диктуют или переписывают
  const chars = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint32Array(12));
  return Array.from(bytes, b => chars[b % chars.length]).join("");
}

async function reasonOf(res: Response): Promise<string> {
  try {
    const data = await res.json();
    if (data?.error) return data.error;
  } catch { /* тело не JSON */ }
  return `HTTP ${res.status}`;
}

function CopyButton({ text, label = "Скопировать" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }
        catch { notify("Не удалось скопировать — выделите текст вручную"); }
      }}
      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[#3f3f44] bg-black/[0.05] hover:bg-black/[0.09] transition-colors"
    >
      {done ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
      {done ? "Скопировано" : label}
    </button>
  );
}

export default function AdminsPage() {
  const [admins, setAdmins] = useState<Admin[]>([]);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState("");
  const [staff, setStaff] = useState<Array<{ id: string; name: string }>>([]);
  const [editing, setEditing] = useState<Admin | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [rolesOpen, setRolesOpen] = useState(false);
  /** Данные для входа нового сотрудника — показываем один раз после создания */
  const [created, setCreated] = useState<{ name: string; email: string; password: string } | null>(null);
  /** «Сейчас» для отметок активности — обновляется с каждой загрузкой списка */
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(async () => {
    const r = await fetch("/api/admins");
    if (r.status === 403) { setForbidden(true); setLoading(false); return; }
    if (!r.ok) { setError(`Не удалось загрузить список: ${await reasonOf(r)}`); setLoading(false); return; }
    const data = await r.json();
    setError("");
    setNow(new Date());
    setAdmins(Array.isArray(data) ? data : []);
    setLoading(false);
  }, []);

  const loadStaff = useCallback(() => {
    fetch("/api/staff").then(r => r.ok ? r.json() : []).then(setStaff).catch(() => {});
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { load(); loadStaff(); }, 0);
    return () => clearTimeout(timer);
  }, [load, loadStaff]);

  const findings = useMemo(() => reviewAccounts(admins, now), [admins, now]);
  const flagged = useMemo(() => new Set(findings.filter(f => f.tone === "warn").flatMap(f => f.ids)), [findings]);
  const supers = admins.filter(a => a.role === "super_admin");
  const assistants = admins.filter(a => a.role !== "super_admin");

  const openCreate = () => { setEditing(null); setFormOpen(true); };
  const openEdit = (a: Admin) => { setEditing(a); setFormOpen(true); };

  const handleDelete = async (a: Admin) => {
    if (!await ask(`Удалить аккаунт «${a.name}»? ${a.email} больше не сможет войти в панель. Задачи, диалоги и история останутся.`)) return;
    const res = await fetch(`/api/admins/${a.id}`, { method: "DELETE" });
    if (!res.ok) { notify(`Не удалось удалить\n\n${await reasonOf(res)}`); return; }
    notify(`Аккаунт «${a.name}» удалён`, "success");
    load(); loadStaff();
  };

  if (forbidden) return (
    <div className="flex flex-col items-center justify-center h-64 text-[#a1a1a6]">
      <ShieldCheck className="h-10 w-10 mb-3" />
      <p className="text-[14px] font-medium text-[#545458]">Доступ запрещён</p>
      <p className="text-[12px] mt-1 text-[#6e6e73]">Аккаунтами сотрудников управляет супер-администратор</p>
    </div>
  );

  return (
    <div className="space-y-5 max-w-[1100px]">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <div className="flex items-center gap-2.5">
            <PageIcon />
            <h1 className="page-title">Администраторы</h1>
            <PageHelp
              title="Администраторы"
              description="Кто входит в панель и что ему там доступно."
              sections={[
                { icon: "➕", title: "Новый сотрудник", body: "«Добавить» → имя, email, пароль (кнопка придумает надёжный). После сохранения появятся данные для входа — скопируйте и передайте сотруднику." },
                { icon: "🗂️", title: "Доступ к разделам", body: "Отметьте разделы, с которыми человек работает. Остальные пропадут из его меню и не откроются даже по прямой ссылке. Изменения действуют без повторного входа, меню обновится в течение 15 секунд." },
                { icon: "👥", title: "Как у другого", body: "Чтобы выдать новому менеджеру те же права, что у коллеги, в окне доступа выберите «Как у…»." },
                { icon: "🔗", title: "Привязка к сотруднику", body: "Ассистент видит в «Задачах» только задачи своей карточки сотрудника. Без привязки задачи у него пустые." },
                { icon: "🩺", title: "Проверка", body: "Вверху страница сама подсказывает, что поправить: дубли аккаунтов, ассистентов без привязки, аккаунты, которыми давно не пользуются." },
              ]}
            />
          </div>
          <p className="text-[12px] text-[#545458] mt-1">
            {loading ? "Загружаем…" : `${admins.length} ${plural(admins.length, "аккаунт", "аккаунта", "аккаунтов")} · ${supers.length} ${plural(supers.length, "супер-админ", "супер-админа", "супер-админов")} · ${assistants.length} ${plural(assistants.length, "ассистент", "ассистента", "ассистентов")}`}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setRolesOpen(o => !o)} className="gap-1.5">
          Чем отличаются роли
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", rolesOpen && "rotate-180")} />
        </Button>
        <Button size="sm" onClick={openCreate} className="gap-1.5">
          <Plus className="h-3.5 w-3.5" />Добавить
        </Button>
      </div>

      {error && <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-[12px] text-red-700">{error}</div>}

      {rolesOpen && <RoleCompare />}

      {findings.length > 0 && <Findings findings={findings} admins={admins} onEdit={openEdit} />}

      {created && (
        <div className="surface p-4 border-l-4 border-l-emerald-500">
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-[#111]">Аккаунт «{created.name}» создан</p>
              <p className="text-[12px] text-[#545458] mt-0.5">Передайте данные для входа сотруднику. Пароль больше нигде не покажется — сохраните его сейчас.</p>
              <pre className="mt-2 rounded-xl bg-black/[0.04] px-3 py-2 font-mono text-[12px] text-[#111] whitespace-pre-wrap">{loginText(created)}</pre>
            </div>
            <div className="flex gap-1.5">
              <CopyButton text={loginText(created)} label="Скопировать всё" />
              <button type="button" onClick={() => setCreated(null)} className="rounded-lg px-2 py-1 text-[11px] font-medium text-[#545458] hover:bg-black/[0.05]">Готово</button>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-10"><div className="w-6 h-6 rounded-full border-2 border-[#111] border-t-transparent animate-spin" /></div>
      ) : (
        <>
          <AccountList title="Супер-администраторы" hint="Полный доступ ко всему" list={supers} now={now} flagged={flagged} onEdit={openEdit} onDelete={handleDelete} />
          <AccountList title="Ассистенты" hint="Только отмеченные разделы, без удаления важного" list={assistants} now={now} flagged={flagged} onEdit={openEdit} onDelete={handleDelete}
            empty="Ассистентов пока нет. Добавьте сотрудника и выберите, с какими разделами он работает." />
        </>
      )}

      <AccountForm
        open={formOpen}
        editing={editing}
        admins={admins}
        staff={staff}
        onClose={() => setFormOpen(false)}
        onSaved={(info) => {
          setFormOpen(false);
          if (info) setCreated(info);
          else notify("Сохранено", "success");
          load(); loadStaff();
        }}
      />
    </div>
  );
}

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

const loginText = (c: { email: string; password: string }) =>
  `Панель клуба: ${typeof window !== "undefined" ? window.location.origin : ""}/login\nEmail: ${c.email}\nПароль: ${c.password}`;

function RoleCompare() {
  return (
    <div className="grid sm:grid-cols-2 gap-3">
      {(Object.keys(ROLES) as Role[]).map(role => {
        const r = ROLES[role];
        return (
          <div key={role} className="surface p-4">
            <div className="flex items-center gap-2 mb-2.5">
              <r.icon className={cn("h-4 w-4", role === "super_admin" ? "text-[#111]" : "text-[#545458]")} />
              <p className="font-semibold text-[13px] text-[#111]">{r.label}</p>
            </div>
            <ul className="space-y-1.5">
              {r.can.map(p => (
                <li key={p} className="flex items-start gap-2 text-[12px] text-[#3f3f44]">
                  <Check className="h-3.5 w-3.5 mt-px shrink-0 text-emerald-600" />{p}
                </li>
              ))}
              {r.cannot.map(p => (
                <li key={p} className="flex items-start gap-2 text-[12px] text-[#545458]">
                  <Lock className="h-3.5 w-3.5 mt-px shrink-0 text-[#86868b]" />Нельзя: {p.charAt(0).toLowerCase() + p.slice(1)}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function Findings({ findings, admins, onEdit }: { findings: Finding[]; admins: Admin[]; onEdit: (a: Admin) => void }) {
  return (
    <div className="surface p-4">
      <p className="text-[13px] font-semibold text-[#111] mb-2.5">Стоит проверить</p>
      <ul className="space-y-2">
        {findings.map((f, i) => {
          const single = f.ids.length === 1 ? admins.find(a => a.id === f.ids[0]) : undefined;
          return (
            <li key={i} className="flex items-start gap-2.5">
              {f.tone === "warn"
                ? <TriangleAlert className="h-4 w-4 mt-px shrink-0 text-amber-600" />
                : <Info className="h-4 w-4 mt-px shrink-0 text-[#6e6e73]" />}
              <p className="text-[12px] leading-relaxed text-[#3f3f44] flex-1">{f.text}</p>
              {single && (
                <button type="button" onClick={() => onEdit(single)} className="shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium text-[#111] bg-black/[0.05] hover:bg-black/[0.09]">
                  Исправить
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function AccountList({ title, hint, list, now, flagged, onEdit, onDelete, empty }: {
  title: string; hint: string; list: Admin[]; now: Date; flagged: Set<string>;
  onEdit: (a: Admin) => void; onDelete: (a: Admin) => void; empty?: string;
}) {
  if (!list.length && !empty) return null;
  return (
    <section>
      <div className="flex items-baseline gap-2 mb-2 px-1">
        <h2 className="text-[13px] font-semibold text-[#111]">{title}</h2>
        <span className="text-[12px] text-[#6e6e73]">{list.length} · {hint}</span>
      </div>
      {list.length === 0 ? (
        <div className="surface p-5 text-[12px] text-[#545458]">{empty}</div>
      ) : (
        <div className="surface overflow-hidden divide-y divide-black/[0.05]">
          {list.map(a => <AccountRow key={a.id} a={a} now={now} warn={flagged.has(a.id)} onEdit={() => onEdit(a)} onDelete={() => onDelete(a)} />)}
        </div>
      )}
    </section>
  );
}

function AccountRow({ a, now, warn, onEdit, onDelete }: { a: Admin; now: Date; warn: boolean; onEdit: () => void; onDelete: () => void }) {
  const isSuper = a.role === "super_admin";
  const open = sectionsFor(a);
  const closed = ALL_KEYS.filter(k => !open.includes(k));
  const online = a.lastSeenAt && now.getTime() - new Date(a.lastSeenAt).getTime() < 10 * 60_000;
  const idle = !a.isMe && isIdle(a, now);

  return (
    <div className="flex flex-wrap sm:flex-nowrap items-start gap-3 px-4 py-3.5 hover:bg-black/[0.015] transition-colors">
      <div className="relative shrink-0">
        <div className={cn(
          "w-10 h-10 rounded-full flex items-center justify-center text-[13px] font-semibold",
          isSuper ? "bg-[#1d1d1f] text-white" : "bg-black/[0.07] text-[#3f3f44]",
        )}>{initials(a.name)}</div>
        {online && <span title="Сейчас в панели" className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-white" />}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={onEdit} className="font-semibold text-[14px] text-[#111] hover:underline underline-offset-2 text-left">{a.name}</button>
          {a.isMe && <span className="rounded-full bg-[#111] text-white px-2 py-px text-[10px] font-semibold">это вы</span>}
          {warn && <TriangleAlert className="h-3.5 w-3.5 text-amber-600" aria-label="Есть замечание" />}
        </div>
        <p className="text-[12px] text-[#545458] mt-0.5 break-all">{a.email}</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[11px] text-[#6e6e73]">
          <span className={cn(online && "text-emerald-700 font-medium", idle && "text-amber-700")}>{seenText(a.lastSeenAt, now)}</span>
          {a.staff
            ? <span className="inline-flex items-center gap-1"><UserRound className="h-3 w-3" />{staffName(a)}</span>
            : !isSuper && <span className="inline-flex items-center gap-1 text-amber-700"><UserRound className="h-3 w-3" />не привязан к сотруднику</span>}
        </div>

        {!isSuper && (
          <div className="mt-2 text-[11px] leading-relaxed">
            {open.length === 0 ? (
              <span className="text-red-700 font-medium">Нет ни одного раздела</span>
            ) : closed.length === 0 ? (
              <span className="text-[#3f3f44]">Открыты все разделы ассистента</span>
            ) : closed.length <= open.length ? (
              <span className="text-[#545458]"><span className="font-medium text-[#3f3f44]">Закрыто:</span> {closed.map(k => SECTION[k].label).join(", ")}</span>
            ) : (
              <span className="text-[#545458]"><span className="font-medium text-[#3f3f44]">Открыто:</span> {open.map(k => SECTION[k].label).join(", ")}</span>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center gap-1 shrink-0 ml-auto">
        <Button variant="outline" size="sm" onClick={onEdit} className="gap-1.5">
          <KeyRound className="h-3.5 w-3.5" />Доступ
        </Button>
        {!a.isMe && (
          <button type="button" onClick={onDelete} title="Удалить аккаунт" aria-label={`Удалить аккаунт ${a.name}`}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-[#86868b] hover:text-red-600 hover:bg-red-50 transition-colors">
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

interface FormState { email: string; name: string; password: string; role: Role; staffUserId: string; sections: SectionKey[] }

function AccountForm({ open, editing, admins, staff, onClose, onSaved }: {
  open: boolean; editing: Admin | null; admins: Admin[]; staff: Array<{ id: string; name: string }>;
  onClose: () => void; onSaved: (created: { name: string; email: string; password: string } | null) => void;
}) {
  const [form, setForm] = useState<FormState>({ email: "", name: "", password: "", role: "assistant", staffUserId: "", sections: [...DEFAULT_SECTIONS] });
  const [showPass, setShowPass] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Форма заполняется при каждом открытии — не тащим данные прошлого сотрудника
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      setError(""); setShowPass(false);
      setForm(editing
        ? { email: editing.email, name: editing.name, password: "", role: editing.role === "super_admin" ? "super_admin" : "assistant", staffUserId: editing.staffUserId ?? "", sections: sectionsFor(editing) }
        : { email: "", name: "", password: "", role: "assistant", staffUserId: "", sections: [...DEFAULT_SECTIONS] });
    }, 0);
    return () => clearTimeout(t);
  }, [open, editing]);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm(f => ({ ...f, [k]: v }));
  const toggle = (k: SectionKey) => setForm(f => ({ ...f, sections: f.sections.includes(k) ? f.sections.filter(x => x !== k) : sortKeys([...f.sections, k]) }));
  const isSuper = form.role === "super_admin";
  const isMe = !!editing?.isMe;
  const others = admins.filter(a => a.role !== "super_admin" && a.id !== editing?.id);
  // Сотрудник уже занят другим аккаунтом — сервер откажет, лучше не предлагать
  const taken = new Set(admins.filter(a => a.staffUserId && a.id !== editing?.id).map(a => a.staffUserId));
  const noStaffForTasks = !isSuper && form.sections.includes("tasks") && !form.staffUserId;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!isSuper && form.sections.length === 0 && !(await ask("Сохранить без разделов? Сотрудник войдёт, но ничего не увидит."))) return;
    if (editing && editing.role !== form.role && !(await ask(isSuper
      ? `Сделать «${form.name || editing.name}» супер-администратором? Он получит полный доступ: удаление, настройки ботов, чужие аккаунты.`
      : `Перевести «${form.name || editing.name}» в ассистенты? Он сразу потеряет доступ к закрытым разделам.`,
    { confirm: isSuper ? "Сделать супер-админом" : "Перевести" }))) return;

    setSaving(true);
    const body: Record<string, unknown> = { ...form, sections: isSuper ? ALL_KEYS : form.sections };
    if (editing && !form.password) delete body.password;
    const res = await fetch(editing ? `/api/admins/${editing.id}` : "/api/admins", {
      method: editing ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setSaving(false);
    if (!res.ok) { setError(await reasonOf(res)); return; }
    onSaved(editing ? null : { name: form.name || form.email, email: form.email.trim().toLowerCase(), password: form.password });
  };

  const label = "text-[12px] font-medium text-[#3f3f44] block mb-1";

  return (
    <Modal open={open} onClose={onClose} title={editing ? `Доступ: ${editing.name}` : "Новый сотрудник"} width="lg">
      <form onSubmit={submit} className="space-y-5">
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className={label}>Имя</label>
            <Input value={form.name} onChange={e => set("name", e.target.value)} placeholder="Имя и фамилия" autoFocus={!editing} />
          </div>
          <div>
            <label className={label}>Email для входа *</label>
            <Input type="email" value={form.email} onChange={e => set("email", e.target.value)} required placeholder="name@company.com" />
          </div>
          <div className="sm:col-span-2">
            <label className={label}>
              {editing ? "Новый пароль" : "Пароль *"}
              {editing && <span className="font-normal text-[#6e6e73] ml-1">— оставьте пустым, чтобы не менять</span>}
            </label>
            <div className="flex gap-1.5">
              <div className="relative flex-1">
                <Input
                  type={showPass ? "text" : "password"}
                  value={form.password}
                  onChange={e => set("password", e.target.value)}
                  required={!editing}
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="не короче 8 символов"
                  className="pr-9 font-mono"
                />
                <button type="button" onClick={() => setShowPass(s => !s)} aria-label={showPass ? "Скрыть пароль" : "Показать пароль"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6e6e73] hover:text-[#111]">
                  {showPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
              <Button type="button" variant="outline" size="sm" className="shrink-0 gap-1.5 h-9"
                onClick={() => { set("password", makePassword()); setShowPass(true); }}>
                <Wand2 className="h-3.5 w-3.5" />Придумать
              </Button>
              {form.password && <div className="self-center"><CopyButton text={form.password} label="" /></div>}
            </div>
          </div>
        </div>

        <div>
          <p className={label}>Роль</p>
          <div className="grid grid-cols-2 gap-2">
            {(Object.keys(ROLES) as Role[]).map(r => {
              const R = ROLES[r];
              const blocked = isMe && r !== "super_admin";
              return (
                <button key={r} type="button" disabled={blocked} onClick={() => set("role", r)}
                  title={blocked ? "Себя понизить нельзя — попросите другого супер-администратора" : undefined}
                  className={cn(
                    "flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors",
                    form.role === r ? "border-[#111] bg-[#111] text-white" : "border-black/10 hover:bg-black/[0.03]",
                    blocked && "opacity-40 cursor-not-allowed",
                  )}>
                  <R.icon className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>
                    <span className="block text-[13px] font-semibold">{R.label}</span>
                    <span className={cn("block text-[11px] mt-0.5", form.role === r ? "text-white/70" : "text-[#6e6e73]")}>
                      {r === "super_admin" ? "Всё, включая удаление и чужие доступы" : "Только выбранные разделы"}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {isSuper ? (
          <div className="rounded-xl bg-black/[0.03] px-4 py-3 text-[12px] text-[#3f3f44]">
            Супер-администратору открыты все разделы — выбирать ничего не нужно.
          </div>
        ) : (
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <p className="text-[12px] font-medium text-[#3f3f44] mr-auto">
                Разделы <span className="font-normal text-[#6e6e73]">· открыто {form.sections.length} из {ALL_KEYS.length}</span>
              </p>
              <button type="button" onClick={() => set("sections", [...ALL_KEYS])} className="text-[11px] font-medium text-[#3f3f44] hover:underline">Все</button>
              <button type="button" onClick={() => set("sections", [...DEFAULT_SECTIONS])} className="text-[11px] font-medium text-[#3f3f44] hover:underline">Все, кроме аналитики</button>
              <button type="button" onClick={() => set("sections", [])} className="text-[11px] font-medium text-[#3f3f44] hover:underline">Снять</button>
              {others.length > 0 && (
                <select
                  value=""
                  onChange={e => { const a = others.find(x => x.id === e.target.value); if (a) set("sections", sectionsFor(a)); }}
                  className="h-7 rounded-lg border border-black/10 bg-white px-2 text-[11px] text-[#3f3f44]"
                  aria-label="Скопировать разделы у другого сотрудника"
                >
                  <option value="">Как у…</option>
                  {others.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              )}
            </div>

            <div className="space-y-3">
              {GROUPS.map(g => (
                <div key={g.title}>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6e6e73] mb-1.5">{g.title}</p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {g.keys.map(k => {
                      const on = form.sections.includes(k);
                      const Icon = navItemFor(SECTION[k].href)?.icon ?? Shield;
                      return (
                        <button key={k} type="button" role="checkbox" aria-checked={on} onClick={() => toggle(k)}
                          className={cn(
                            "flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-[12px] font-medium transition-colors",
                            on ? "border-[#111] bg-[#111]/[0.04] text-[#111]" : "border-black/10 text-[#6e6e73] hover:bg-black/[0.03]",
                          )}>
                          <span className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded border", on ? "bg-[#111] border-[#111]" : "border-black/25 bg-white")}>
                            {on && <Check className="h-3 w-3 text-white" strokeWidth={3} />}
                          </span>
                          <Icon className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{SECTION[k].label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-3 flex items-start gap-1.5 text-[11px] text-[#6e6e73]">
              <Lock className="h-3 w-3 mt-0.5 shrink-0" />
              Только для супер-админа, ассистенту не выдаются: {SUPER_ONLY_SECTIONS.join(", ")}.
            </p>
          </div>
        )}

        {!isSuper && (
          <div>
            <label className={label}>Карточка сотрудника клуба</label>
            <select value={form.staffUserId} onChange={e => set("staffUserId", e.target.value)}
              className={cn("w-full h-9 rounded-lg border bg-white px-2 text-[13px]", noStaffForTasks ? "border-amber-400" : "border-black/10")}>
              <option value="">— не привязан</option>
              {staff.map(s => <option key={s.id} value={s.id} disabled={taken.has(s.id)}>{s.name}{taken.has(s.id) ? " — уже привязан" : ""}</option>)}
            </select>
            <p className={cn("text-[11px] mt-1", noStaffForTasks ? "text-amber-700" : "text-[#6e6e73]")}>
              {noStaffForTasks
                ? "Без привязки в «Задачах» будет пусто и создать задачу не получится."
                : "По ней ассистент видит в «Задачах» свои задачи. Сотрудники — резиденты с галочкой «Сотрудник»."}
            </p>
          </div>
        )}

        {error && <div className="rounded-xl border border-red-100 bg-red-50 px-3 py-2 text-[12px] text-red-700">{error}</div>}

        <div className="flex justify-end gap-2 pt-3 border-t border-black/[0.06]">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>Отмена</Button>
          <Button type="submit" size="sm" disabled={saving}>{saving ? "Сохраняем…" : editing ? "Сохранить" : "Создать аккаунт"}</Button>
        </div>
      </form>
    </Modal>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Plus, X, Trash2, Edit2, ShieldCheck, Shield, Eye, EyeOff } from "lucide-react";
import { formatDate } from "@/lib/utils";
import { PageHelp } from "@/components/ui/page-help";
import { SECTIONS, DEFAULT_SECTIONS, sectionsFor, type SectionKey } from "@/lib/section-access";

interface Admin {
  id: string; email: string; name: string; role: string; createdAt: string;
  canSeeAnalytics: boolean; sectionAccess: string | null;
  staffUserId: string | null; staff: { id: string; firstName: string; lastName: string | null } | null;
}

const ROLE_LABEL: Record<string, string> = {
  super_admin: "Супер-админ",
  assistant: "Ассистент",
};

// Список соответствует тому, что реально проверяется на сервере
const ROLE_PERMISSIONS: Record<string, string[]> = {
  super_admin: [
    "Полный доступ ко всем разделам",
    "Управление администраторами",
    "Удаление: мероприятия, рассылки, база знаний, группы, медиатека, резиденты",
    "Выбор доступных разделов для каждого сотрудника",
    "Счета и оплаты, тарифы, сценарий бота",
    "Настройки бота и резервные копии",
  ],
  assistant: [
    "Доступ только к разделам, выбранным супер-администратором",
    "Рассылки, база знаний, медиатека: создание и правка",
    "Работа с диалогами",
    "Резиденты: добавление и правка",
    "Задачи: только свои — по привязке к сотруднику",
    "Аналитика — только если супер-админ открыл доступ",
    "НЕТ доступа к удалению",
    "НЕТ доступа к счетам и оплатам, тарифам и сценарию бота",
    "НЕТ доступа к настройкам бота",
    "НЕТ доступа к администраторам",
  ],
};

function ShowPassword({ value }: { value: string }) {
  const [show, setShow] = useState(false);
  return (
    <div className="flex items-center gap-1.5">
      <span className="font-mono text-[12px] text-[#333]">{show ? value : "••••••••"}</span>
      <button type="button" onClick={() => setShow(s => !s)} className="text-[#86868b] hover:text-[#3f3f44]">
        {show ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}

export default function AdminsPage() {
  const [admins, setAdmins] = useState<Admin[]>([]);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Admin | null>(null);
  const [form, setForm] = useState({ email: "", name: "", password: "", role: "assistant", staffUserId: "", sections: [...DEFAULT_SECTIONS] as SectionKey[] });
  const [staff, setStaff] = useState<Array<{ id: string; name: string }>>([]);
  const [showPass, setShowPass] = useState(false);
  const [generatedPass, setGeneratedPass] = useState("");
  const [error, setError] = useState("");

  const reasonOf = async (res: Response): Promise<string> => {
    try {
      const data = await res.json();
      if (data?.error) return data.error;
    } catch { /* тело не JSON */ }
    return `HTTP ${res.status}`;
  };

  const load = useCallback(async () => {
    const r = await fetch("/api/admins");
    if (r.status === 403) { setForbidden(true); setLoading(false); return; }
    // Раньше при 500 в состояние попадал объект ошибки и список ронял рендер
    if (!r.ok) { setError(`Не удалось загрузить список: ${await reasonOf(r)}`); setLoading(false); return; }
    const data = await r.json();
    setError("");
    setAdmins(Array.isArray(data) ? data : []);
    setLoading(false);
  }, []);

  useEffect(() => { const timer = setTimeout(() => { load(); fetch("/api/staff").then(r => r.ok ? r.json() : []).then(setStaff).catch(() => {}); }, 0); return () => clearTimeout(timer); }, [load]);

  const generatePassword = () => {
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%";
    const pass = Array.from({ length: 12 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
    setForm(f => ({ ...f, password: pass }));
    setGeneratedPass(pass);
  };

  const openCreate = () => {
    setEditing(null);
    setForm({ email: "", name: "", password: "", role: "assistant", staffUserId: "", sections: [...DEFAULT_SECTIONS] as SectionKey[] });
    setGeneratedPass("");
    setShowForm(true);
  };

  const openEdit = (a: Admin) => {
    setEditing(a);
    setForm({ email: a.email, name: a.name, password: "", role: a.role, staffUserId: a.staffUserId ?? "", sections: sectionsFor(a) });
    setGeneratedPass("");
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const method = editing ? "PATCH" : "POST";
    const url = editing ? `/api/admins/${editing.id}` : "/api/admins";
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    if (!res.ok) { alert(`Не удалось сохранить\n\n${await reasonOf(res)}`); return; }
    setShowForm(false);
    load();
  };

  const handleDelete = async (a: Admin) => {
    if (!confirm(`Удалить администратора «${a.name}» (${a.email})?`)) return;
    const res = await fetch(`/api/admins/${a.id}`, { method: "DELETE" });
    // Отказ («нельзя удалить себя», «последний супер-админ») раньше проглатывался
    if (!res.ok) { alert(`Не удалось удалить\n\n${await reasonOf(res)}`); return; }
    load();
  };

  if (forbidden) return (
    <div className="flex flex-col items-center justify-center h-64 text-[#a1a1a6]">
      <ShieldCheck className="h-10 w-10 mb-3" />
      <p className="text-[14px] font-medium text-[#6e6e73]">Доступ запрещён</p>
      <p className="text-[12px] mt-1">Только Супер-админ может управлять сотрудниками</p>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-heading font-bold text-[22px] text-[#111] tracking-[-0.02em]">Администраторы</h1>
            <PageHelp
              title="Администраторы"
              description="Управление доступом к панели. Добавляйте сотрудников и назначайте им роли."
              sections={[
                { icon: "➕", title: "Добавить администратора", body: "Нажмите «Добавить», введите email и пароль. Сотрудник сможет войти в панель с этими данными." },
                { icon: "🛡️", title: "Роль «Супер-админ»", body: "Полный доступ, включая удаление данных, настройки бота и управление администраторами." },
                { icon: "👤", title: "Роль «Ассистент»", body: "Ведёт мероприятия, рассылки, базу знаний и диалоги. Не может ничего удалять, менять настройки бота и управлять администраторами." },
                { icon: "📊", title: "Доступ к разделам", body: "Откройте редактирование сотрудника и отметьте нужные разделы. Например, можно разрешить мероприятия и закрыть мастермайнд. Доступ обновится без повторного входа, меню — в течение 15 секунд." },
                { icon: "🔑", title: "Смена пароля и email", body: "Кнопка «Редактировать» позволяет изменить имя, email, пароль и роль. Пароль — не короче 8 символов." },
              ]}
            />
          </div>
          <p className="text-[12px] text-[#6e6e73] mt-0.5">{admins.length} сотрудников с доступом</p>
        </div>
        <Button size="sm" onClick={openCreate} className="gap-1.5">
          <Plus className="h-3.5 w-3.5" />Добавить
        </Button>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-100 rounded-xl px-4 py-3 text-[12px] text-red-600">
          {error}
        </div>
      )}

      {/* Роли */}
      <div className="grid sm:grid-cols-2 gap-3">
        {Object.entries(ROLE_PERMISSIONS).map(([role, perms]) => (
          <div key={role} className="surface p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06),0_4px_16px_rgba(0,0,0,0.04)]">
            <div className="flex items-center gap-2 mb-3">
              {role === "super_admin"
                ? <ShieldCheck className="h-4 w-4 text-[#111]" />
                : <Shield className="h-4 w-4 text-[#6e6e73]" />}
              <p className="font-semibold text-[13px] text-[#111]">{ROLE_LABEL[role]}</p>
            </div>
            <ul className="space-y-1">
              {perms.map(p => (
                <li key={p} className={`flex items-start gap-1.5 text-[11.5px] ${p.startsWith("НЕТ") ? "text-red-400" : "text-[#3f3f44]"}`}>
                  <span className="mt-0.5 shrink-0">{p.startsWith("НЕТ") ? "✕" : "✓"}</span>
                  {p.replace("НЕТ доступа к ", "Нет: ")}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {/* Create / Edit form */}
      {showForm && (
        <div className="surface p-5 shadow-[0_1px_3px_rgba(0,0,0,0.06),0_8px_32px_rgba(0,0,0,0.06)]">
          <div className="flex items-center justify-between mb-4">
            <p className="font-semibold text-[13px]">{editing ? "Редактировать" : "Новый администратор"}</p>
            <button onClick={() => setShowForm(false)} className="w-6 h-6 flex items-center justify-center rounded-full bg-black/5 hover:bg-black/10">
              <X className="h-3 w-3 text-[#4a4a4f]" />
            </button>
          </div>
          <form onSubmit={handleSubmit} className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-medium text-[#636366] block mb-1">Email *</label>
              <Input
                type="email"
                value={form.email}
                onChange={e => setForm({ ...form, email: e.target.value })}
                required
                placeholder="name@company.com"
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-[#636366] block mb-1">Имя</label>
              <Input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Иван Иванов" />
            </div>
            <div>
              <label className="text-[11px] font-medium text-[#636366] block mb-1">
                Пароль {!editing && "*"}
                {editing && <span className="text-[#86868b] ml-1">(оставьте пустым чтобы не менять)</span>}
              </label>
              <div className="flex gap-1.5">
                <div className="relative flex-1">
                  <Input
                    type={showPass ? "text" : "password"}
                    value={form.password}
                    onChange={e => setForm({ ...form, password: e.target.value })}
                    required={!editing}
                    minLength={8}
                    placeholder="минимум 8 символов"
                  />
                  <button type="button" onClick={() => setShowPass(s => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#86868b] hover:text-[#3f3f44]">
                    {showPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={generatePassword} className="shrink-0">
                  Сгенерировать
                </Button>
              </div>
              {generatedPass && (
                <div className="mt-1.5 flex items-center gap-2 bg-amber-50 border border-amber-100 rounded-xl px-3 py-2">
                  <span className="text-[11px] text-amber-700">Сохраните пароль:</span>
                  <ShowPassword value={generatedPass} />
                </div>
              )}
            </div>
            <div>
              <label className="text-[11px] font-medium text-[#636366] block mb-1">Роль</label>
              <div className="flex gap-2">
                {[
                  { v: "assistant", l: "Ассистент", icon: Shield },
                  { v: "super_admin", l: "Супер-админ", icon: ShieldCheck },
                ].map(({ v, l, icon: Icon }) => (
                  <button key={v} type="button" onClick={() => setForm({ ...form, role: v })}
                    className={`flex-1 flex items-center gap-1.5 justify-center py-2 rounded-xl text-[12px] font-medium border transition-all ${form.role === v ? "bg-[#111] text-white border-[#111]" : "border-black/10 text-[#3f3f44] hover:bg-black/[0.04]"}`}>
                    <Icon className="h-3.5 w-3.5" />{l}
                  </button>
                ))}
              </div>
            </div>
            <fieldset className="sm:col-span-2 rounded-xl border border-black/10 p-3" disabled={form.role === "super_admin"}>
              <legend className="px-1 text-[13px] font-medium">Доступные разделы</legend>
              <p className="text-[11px] text-[#636366] mb-3">{form.role === "super_admin" ? "У супер-администратора доступны все разделы." : "Отметьте разделы для этого сотрудника. Остальные будут скрыты и недоступны по прямой ссылке."}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {SECTIONS.map(section => <label key={section.key} className="flex items-center gap-2 text-[12px] cursor-pointer">
                  <input type="checkbox" className="h-4 w-4 accent-[#111]" checked={form.role === "super_admin" || form.sections.includes(section.key)}
                    onChange={e => setForm(f => ({ ...f, sections: e.target.checked ? [...f.sections, section.key] : f.sections.filter(k => k !== section.key) }))} />
                  {section.label}
                </label>)}
              </div>
              {form.role !== "super_admin" && <div className="flex gap-3 mt-3 text-[11px]">
                <button type="button" className="underline" onClick={() => setForm(f => ({ ...f, sections: SECTIONS.map(s => s.key) }))}>Выбрать все</button>
                <button type="button" className="underline" onClick={() => setForm(f => ({ ...f, sections: [] }))}>Снять все</button>
              </div>}
              <p className="text-[10.5px] text-[#6e6e73] mt-3">Счета и оплаты, тарифы, сценарий бота, опросы, боты и управление аккаунтами доступны только супер-администратору. Права на удаление и учёт оплат определяются ролью.</p>
            </fieldset>
            <div className="sm:col-span-2">
              <label className="text-[11px] font-medium text-[#636366] block mb-1">Сотрудник клуба</label>
              <select value={form.staffUserId} onChange={e => setForm({ ...form, staffUserId: e.target.value })}
                className="w-full h-9 rounded-lg border border-black/10 bg-white/80 px-2 text-[12.5px]">
                <option value="">— не привязан</option>
                {staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <p className="text-[10.5px] text-[#86868b] mt-1">Ассистент видит в «Задачах» только задачи этого сотрудника. Сотрудники — карточки резидентов с галочкой «Сотрудник».</p>
            </div>
            <div className="sm:col-span-2 flex justify-end gap-2 pt-1 border-t border-black/[0.05]">
              <Button type="button" variant="outline" size="sm" onClick={() => setShowForm(false)}>Отмена</Button>
              <Button type="submit" size="sm">Сохранить</Button>
            </div>
          </form>
        </div>
      )}

      {/* List */}
      {loading ? (
        <div className="flex justify-center py-10"><div className="w-6 h-6 rounded-full border-2 border-[#111] border-t-transparent animate-spin" /></div>
      ) : (
        <div className="surface overflow-hidden">
          <div className="divide-y divide-black/[0.04]">
            {admins.map(a => (
              <div key={a.id} className="flex items-center gap-3 px-4 py-3.5">
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${a.role === "super_admin" ? "bg-[#111]" : "bg-black/6"}`}>
                  {a.role === "super_admin"
                    ? <ShieldCheck className="h-4 w-4 text-white" />
                    : <Shield className="h-4 w-4 text-[#636366]" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-medium text-[13px] text-[#111]">{a.name}</p>
                    <Badge variant={a.role === "super_admin" ? "default" : "secondary"}>
                      {ROLE_LABEL[a.role]}
                    </Badge>
                    {a.role !== "super_admin" && <Badge variant="secondary">Разделов: {sectionsFor(a).length}</Badge>}
                  </div>
                  <p className="text-[11px] text-[#6e6e73] mt-0.5">{a.email} · в системе с {formatDate(a.createdAt)}{a.staff && ` · сотрудник: ${a.staff.firstName} ${a.staff.lastName ?? ""}`.trimEnd()}</p>
                </div>
                <div className="flex gap-1 shrink-0">
                  <button onClick={() => openEdit(a)} title="Редактировать аккаунт и доступ к разделам" aria-label={`Редактировать доступ: ${a.name}`} className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/6 transition-colors">
                    <Edit2 className="h-3.5 w-3.5 text-[#6e6e73]" />
                  </button>
                  <button onClick={() => handleDelete(a)} className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-red-50 transition-colors">
                    <Trash2 className="h-3.5 w-3.5 text-red-400" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

    </div>
  );
}

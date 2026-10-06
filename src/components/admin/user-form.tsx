"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { BusinessSources } from "@/components/admin/business-sources";

/**
 * Форма резидента.
 *
 * Живёт отдельно от страниц: её открывают и список резидентов, и карточка
 * человека. Пока форма была вписана в список, правка из карточки означала бы
 * вторую копию тех же полей — и анкета в двух местах разъезжалась бы.
 */

export interface UserFormValues {
  telegramId: string; username: string; firstName: string; lastName: string;
  phone: string; status: string;
  /** Сотрудник клуба, а не резидент: ботом пользуется так же */
  isStaff: boolean;
  /** Модератор клуба — резидент с ролью, плашка в списке */
  isModerator: boolean;
  bizField: string; bizDescription: string; about: string; internalNote: string;
  /** Юрлицо для договора */
  legalType: string; legalName: string; inn: string; requisites: string;
  /** Когда вступил в клуб и когда вышел — обе в виде «ГГГГ-ММ-ДД» или пусто */
  joinedAt: string; leftAt: string;
  /** Стадия нужна форме, чтобы понять, можно ли править дату выхода */
  stage: string;
}

export const emptyUserForm: UserFormValues = {
  telegramId: "", username: "", firstName: "", lastName: "", phone: "", status: "active",
  isStaff: false, isModerator: false,
  bizField: "", bizDescription: "", about: "", internalNote: "",
  legalType: "", legalName: "", inn: "", requisites: "",
  joinedAt: "", leftAt: "", stage: "active",
};

/** Значения формы по карточке из базы — поля там nullable, в форме всегда строки */
export function userFormValues(u: Partial<Record<string, string | boolean | null>>): UserFormValues {
  const str = (v: string | boolean | null | undefined) => (typeof v === "string" ? v : "");
  return {
    telegramId: str(u.telegramId), username: str(u.username), firstName: str(u.firstName),
    lastName: str(u.lastName), phone: str(u.phone), status: str(u.status) || "active",
    isStaff: u.isStaff === true,
    isModerator: u.isModerator === true,
    bizField: str(u.bizField), bizDescription: str(u.bizDescription),
    about: str(u.about), internalNote: str(u.internalNote),
    legalType: str(u.legalType), legalName: str(u.legalName), inn: str(u.inn), requisites: str(u.requisites),
    joinedAt: dateInput(u.joinedAt), leftAt: dateInput(u.leftAt), stage: str(u.stage) || "active",
  };
}

/** ISO из базы → «ГГГГ-ММ-ДД» для поля даты, по московскому дню */
function dateInput(v: string | boolean | null | undefined): string {
  if (typeof v !== "string" || !v) return "";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** Достаёт текст ошибки из ответа сервера */
export async function reasonOf(res: Response): Promise<string> {
  try {
    const data = await res.json();
    if (data?.error) return data.error;
  } catch { /* тело не JSON */ }
  return `HTTP ${res.status}`;
}

export function UserForm({
  initial,
  onCancel,
  onSaved,
  userId,
}: {
  initial: UserFormValues;
  onCancel: () => void;
  /** Вызывается после успешного сохранения — со свежей карточкой из ответа */
  onSaved: (user: { id: string }) => void;
  /** Пусто — создаём нового резидента */
  userId?: string;
}) {
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const payload: Partial<UserFormValues> = { ...form };
    delete payload.stage;
    const res = await fetch(userId ? `/api/users/${userId}` : "/api/users", {
      method: userId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      // stage — только для формы: стадию меняет CRM, а не эта кнопка
      body: JSON.stringify(payload),
    });
    setSaving(false);
    // Форму не закрываем при ошибке — иначе введённое пропадёт
    if (!res.ok) { alert(`Не удалось сохранить\n\n${await reasonOf(res)}`); return; }
    onSaved(await res.json());
  };

  return (
    <form onSubmit={submit} className="grid sm:grid-cols-2 gap-2.5">
      {([
        { k: "firstName",  l: "Имя *",        req: true },
        { k: "lastName",   l: "Фамилия" },
        { k: "phone",      l: "Телефон",      placeholder: "+7 900 123-45-67" },
        { k: "username",   l: "Username",     placeholder: "@username" },
        { k: "telegramId", l: "Telegram ID",  placeholder: "если известен — необязательно" },
      ] as { k: "firstName" | "lastName" | "phone" | "username" | "telegramId"; l: string; req?: boolean; placeholder?: string }[]).map(({ k, l, req, placeholder }) => (
        <div key={k}>
          <label className="text-[11px] font-medium text-[#888] block mb-1">{l}</label>
          <Input value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })} required={req} placeholder={placeholder} />
        </div>
      ))}
      <div className="sm:col-span-2 -mt-0.5">
        <p className="text-[11px] text-[#aaa] leading-relaxed">
          Telegram ID заполнять не нужно — узнать его по имени или телефону невозможно.
          Сохраните карточку, и панель выдаст ссылку-приглашение: резидент нажмёт её,
          и ID подставится сам. Если укажете телефон, резидент найдётся и по номеру.
        </p>
      </div>
      {/* «Статус» здесь — только доступ к боту, не членство и не этап в клубе.
          Раньше поле называлось «Статус: Активен / Заблокирован», и его путали
          с выходом из клуба */}
      <div>
        <label className="text-[11px] font-medium text-[#888] block mb-1">Доступ к боту</label>
        <select value={form.status} onChange={e => setForm({ ...form, status: e.target.value })}
          disabled={form.stage === "left"}
          className="h-9 w-full rounded-xl border border-black/10 bg-white/80 px-3 text-[13px] text-[#111] focus:outline-none focus:ring-2 focus:ring-black/12 disabled:opacity-60">
          <option value="active">Открыт</option>
          <option value="blocked">Закрыт</option>
        </select>
        {form.stage === "left" && (
          <p className="text-[11px] text-[#aaa] mt-1">Человек вышел из клуба — доступ откроется, когда его вернут кнопкой «Вернуть в клуб» на карточке</p>
        )}
      </div>
      {/* Сотрудники тоже сидят в боте, но это не резиденты: членство с них
          не спрашивают, и в списках клуба их нужно отличать. Модератор — наоборот,
          резидент: роль добавляет плашку, членство остаётся */}
      <div className="flex items-end gap-2">
        <label className="flex items-center gap-2 h-9 px-3 rounded-xl border border-black/10 bg-white/80 flex-1 cursor-pointer">
          <input
            type="checkbox"
            checked={form.isStaff}
            onChange={e => setForm({ ...form, isStaff: e.target.checked })}
            className="h-3.5 w-3.5 accent-[#111]"
          />
          <span className="text-[13px] text-[#111]">Сотрудник</span>
        </label>
        <label className="flex items-center gap-2 h-9 px-3 rounded-xl border border-black/10 bg-white/80 flex-1 cursor-pointer">
          <input
            type="checkbox"
            checked={form.isModerator}
            onChange={e => setForm({ ...form, isModerator: e.target.checked })}
            className="h-3.5 w-3.5 accent-violet-600"
          />
          <span className="text-[13px] text-[#111]">Модератор</span>
        </label>
      </div>

      {/* Даты в клубе. createdAt для этого не годится: у импортированных
          карточек он у всех один — день импорта */}
      <div>
        <label className="text-[12px] font-medium text-[#6e6e73] mb-1.5 block">Вступил в клуб</label>
        <Input type="date" value={form.joinedAt} onChange={e => setForm({ ...form, joinedAt: e.target.value })} />
      </div>
      <div>
        <label className="text-[12px] font-medium text-[#6e6e73] mb-1.5 block">Вышел из клуба</label>
        <Input
          type="date"
          value={form.leftAt}
          onChange={e => setForm({ ...form, leftAt: e.target.value })}
          disabled={form.stage !== "left"}
        />
        <p className="text-[11px] text-[#aaa] mt-1">
          {form.stage === "left"
            ? "Здесь можно уточнить дату"
            : "Выход отмечается кнопкой «Вышел» на карточке — там указывается причина"}
        </p>
      </div>

      {/* ── Анкета: по ней ИИ подбирает пары в Квантум Кофе ── */}
      <div className="sm:col-span-2 rounded-[12px] border border-black/[0.07] bg-black/[0.015] p-3.5 space-y-3">
        <div>
          <p className="text-[12px] font-semibold text-[#3a3a3c]">Анкета резидента</p>
          <p className="text-[11px] text-[#aaa] mt-0.5">
            По этим полям ИИ подбирает пары в Квантум Кофе и объясняет, чем люди полезны друг другу.
          </p>
        </div>

        <BusinessSources key={`${form.legalName}:${form.inn}`} name={form.legalName} inn={form.inn}
          onApply={(description, field) => setForm(current => ({ ...current, bizDescription: description, ...(field ? { bizField: field } : {}) }))} />

        <div>
          <label className="text-[11px] font-medium text-[#888] block mb-1">Направление бизнеса</label>
          <Input
            value={form.bizField}
            onChange={e => setForm({ ...form, bizField: e.target.value })}
            placeholder="Строительство, производство, инвестиции"
          />
        </div>

        <div>
          <label className="text-[11px] font-medium text-[#888] block mb-1">Описание бизнеса</label>
          <Textarea
            value={form.bizDescription}
            onChange={e => setForm({ ...form, bizDescription: e.target.value })}
            rows={3}
            placeholder="Чем занимается компания, какие направления"
            className="text-[12px] resize-none"
          />
        </div>

        <div>
          <label className="text-[11px] font-medium text-[#888] block mb-1">О резиденте</label>
          <Textarea
            value={form.about}
            onChange={e => setForm({ ...form, about: e.target.value })}
            rows={3}
            placeholder="Опыт, чем силён, что ищет"
            className="text-[12px] resize-none"
          />
        </div>

        <div>
          <label className="text-[11px] font-medium text-amber-700 block mb-1">
            Внутренняя пометка — резидентам не показывается
          </label>
          <Textarea
            value={form.internalNote}
            onChange={e => setForm({ ...form, internalNote: e.target.value })}
            rows={2}
            placeholder="Например: возможный партнёр по коворкингу"
            className="text-[12px] resize-none border-amber-200 bg-amber-50/40"
          />
          <p className="text-[11px] text-[#aaa] mt-1">
            Видна только в панели. ИИ учитывает её при подборе пары, но в текст знакомства она не попадает —
            тексты собираются отдельным запросом, без этого поля.
          </p>
        </div>

        <div className="pt-2 border-t border-black/[0.06] space-y-2.5">
          <p className="text-[11px] font-medium text-[#888]">Юрлицо — для договора и счёта</p>
          <div className="grid grid-cols-2 gap-2">
            <select
              value={form.legalType}
              onChange={e => setForm({ ...form, legalType: e.target.value })}
              className="h-9 rounded-lg border border-black/10 bg-white/80 px-2 text-[12.5px]"
            >
              <option value="">Тип не указан</option>
              <option value="ip">ИП</option>
              <option value="ooo">ООО</option>
              <option value="self_employed">Самозанятый</option>
              <option value="none">Физлицо</option>
            </select>
            <Input value={form.inn} onChange={e => setForm({ ...form, inn: e.target.value })} placeholder="ИНН" className="text-[12.5px]" />
          </div>
          <Input value={form.legalName} onChange={e => setForm({ ...form, legalName: e.target.value })} placeholder="Название ИП / ООО" className="text-[12.5px]" />
          <Textarea value={form.requisites} onChange={e => setForm({ ...form, requisites: e.target.value })} rows={3} placeholder="Р/с, банк, БИК, юр. адрес" className="text-[12px] font-mono resize-none" />
        </div>
      </div>

      <div className="sm:col-span-2 flex justify-end gap-2 pt-1">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>Отмена</Button>
        <Button type="submit" size="sm" disabled={saving}>{saving ? "Сохранение…" : "Сохранить"}</Button>
      </div>
    </form>
  );
}

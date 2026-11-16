"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { BusinessSources } from "@/components/admin/business-sources";
import { ChevronRight } from "lucide-react";
import { notify } from "@/components/ui/feedback";
import { parseBirthday, formatBirthday, birthdayInput, daysUntilBirthday, turningAge, whenText, yearsText } from "@/lib/birthday";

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
  /** Когда вступил в клуб — «ГГГГ-ММ-ДД» или пусто. Дата выхода правится
   *  в «Пути в клубе», рядом с причиной: здесь она была второй копией */
  joinedAt: string;
  /** Стадия нужна форме, чтобы понять, можно ли править дату выхода */
  stage: string;
  /** День рождения как его набирают: «12.03.1985» или «12.03». Разбирает сервер */
  birthday: string;
}

export const emptyUserForm: UserFormValues = {
  telegramId: "", username: "", firstName: "", lastName: "", phone: "", status: "active",
  isStaff: false, isModerator: false,
  bizField: "", bizDescription: "", about: "", internalNote: "",
  legalType: "", legalName: "", inn: "", requisites: "",
  joinedAt: "", stage: "active", birthday: "",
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
    joinedAt: dateInput(u.joinedAt), stage: str(u.stage) || "active",
    birthday: birthdayInput(str(u.birthday)),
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

/** Разделы формы: открыт тот, ради которого её открыли, остальные свёрнуты */
export type UserFormSection = "profile" | "legal" | "service";

/** Свёрнутый раздел: в заголовке — что в нём сейчас, чтобы не раскрывать зря */
function Fold({ title, status, open, children }: {
  title: string; status: string; open: boolean; children: React.ReactNode;
}) {
  return (
    <details open={open} className="sm:col-span-2 group rounded-[12px] border border-black/[0.07] bg-black/[0.015]">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-2.5 select-none">
        <ChevronRight className="h-3.5 w-3.5 text-[#86868b] transition-transform group-open:rotate-90" />
        <span className="text-[12px] font-semibold text-[#3a3a3c]">{title}</span>
        <span className="text-[11px] text-[#86868b] truncate">{status}</span>
      </summary>
      <div className="px-3.5 pb-3.5 space-y-3">{children}</div>
    </details>
  );
}

const LEGAL_LABEL: Record<string, string> = { ip: "ИП", ooo: "ООО", self_employed: "Самозанятый", none: "Физлицо" };

export function UserForm({
  initial,
  onCancel,
  onSaved,
  userId,
  section,
}: {
  /** Какой раздел раскрыть сразу. Пусто — все свёрнуты, видны только контакты */
  section?: UserFormSection;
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
    // stage — только для формы: стадию меняет CRM, а не эта кнопка
    delete payload.stage;
    const res = await fetch(userId ? `/api/users/${userId}` : "/api/users", {
      method: userId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    setSaving(false);
    // Форму не закрываем при ошибке — иначе введённое пропадёт
    if (!res.ok) { notify(`Не удалось сохранить\n\n${await reasonOf(res)}`); return; }
    onSaved(await res.json());
  };

  const profileFilled = [form.bizField, form.bizDescription, form.about].filter(v => v.trim()).length;
  const legalSummary = [LEGAL_LABEL[form.legalType], form.legalName, form.inn && `ИНН ${form.inn}`].filter(Boolean).join(" · ");
  const serviceSummary = [
    form.status === "blocked" ? "доступ закрыт" : "доступ открыт",
    form.isStaff && "сотрудник",
    form.isModerator && "модератор",
    form.joinedAt && `в клубе с ${form.joinedAt.split("-").reverse().join(".")}`,
    form.telegramId ? "Telegram ID есть" : "ждём вход в бот",
  ].filter(Boolean).join(" · ");

  /*
   * Сверху — только контакты, остальное свёрнуто по разделам. Раньше форма
   * разворачивала все два десятка полей разом: ради смены телефона приходилось
   * листать анкету, юрлицо и реквизиты. В заголовке раздела видно, что в нём
   * лежит, а раскрыт сразу тот, ради которого форму открыли
   */
  return (
    <form onSubmit={submit} className="grid sm:grid-cols-2 gap-2.5">
      {([
        { k: "firstName",  l: "Имя *",        req: true },
        { k: "lastName",   l: "Фамилия" },
        { k: "phone",      l: "Телефон",      placeholder: "+7 900 123-45-67" },
        { k: "username",   l: "Ник в Telegram", placeholder: "@username" },
      ] as { k: "firstName" | "lastName" | "phone" | "username"; l: string; req?: boolean; placeholder?: string }[]).map(({ k, l, req, placeholder }) => (
        <div key={k}>
          <label className="text-[11px] font-medium text-[#636366] block mb-1">{l}</label>
          <Input value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })} required={req} placeholder={placeholder} />
        </div>
      ))}

      <BirthdayField value={form.birthday} onChange={birthday => setForm({ ...form, birthday })} />

      {/* ── Анкета: по ней ИИ подбирает пары в Квантум Кофе ── */}
      <Fold
        title="Анкета"
        status={profileFilled ? `заполнено ${profileFilled} из 3` : "не заполнена — подбор в Квантум Кофе будет неточным"}
        open={section === "profile"}
      >
        <p className="text-[11px] text-[#86868b]">
          По этим полям ИИ подбирает пары в Квантум Кофе и объясняет, чем люди полезны друг другу.
        </p>

        <BusinessSources key={`${form.legalName}:${form.inn}`} name={form.legalName} inn={form.inn}
          onApply={(description, field) => setForm(current => ({ ...current, bizDescription: description, ...(field ? { bizField: field } : {}) }))} />

        <div>
          <label className="text-[11px] font-medium text-[#636366] block mb-1">Направление бизнеса</label>
          <Input
            value={form.bizField}
            onChange={e => setForm({ ...form, bizField: e.target.value })}
            placeholder="Строительство, производство, инвестиции"
          />
        </div>

        <div>
          <label className="text-[11px] font-medium text-[#636366] block mb-1">Описание бизнеса</label>
          <Textarea
            value={form.bizDescription}
            onChange={e => setForm({ ...form, bizDescription: e.target.value })}
            rows={3}
            placeholder="Чем занимается компания, какие направления"
            className="text-[12px] resize-none"
          />
        </div>

        <div>
          <label className="text-[11px] font-medium text-[#636366] block mb-1">О резиденте</label>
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
          <p className="text-[11px] text-[#86868b] mt-1">
            Видна только в панели. ИИ учитывает её при подборе пары, но в текст знакомства она не попадает —
            тексты собираются отдельным запросом, без этого поля.
          </p>
        </div>
      </Fold>

      {/* ── Юрлицо: нужно только к договору, поэтому не на виду ── */}
      <Fold title="Юрлицо и реквизиты" status={legalSummary || "не указано"} open={section === "legal"}>
        <p className="text-[11px] text-[#86868b]">
          Для договора и счёта. Проще вписать только ИНН в карточке и нажать «Проверить» — тип и название подтянутся из реестра.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <select
            value={form.legalType}
            onChange={e => setForm({ ...form, legalType: e.target.value })}
            className="h-9 rounded-lg border border-black/10 bg-white/80 px-2 text-[13px]"
          >
            <option value="">Тип не указан</option>
            <option value="ip">ИП</option>
            <option value="ooo">ООО</option>
            <option value="self_employed">Самозанятый</option>
            <option value="none">Физлицо</option>
          </select>
          <Input value={form.inn} onChange={e => setForm({ ...form, inn: e.target.value })} placeholder="ИНН" className="text-[13px]" />
        </div>
        <Input value={form.legalName} onChange={e => setForm({ ...form, legalName: e.target.value })} placeholder="Название ИП / ООО" className="text-[13px]" />
        <Textarea value={form.requisites} onChange={e => setForm({ ...form, requisites: e.target.value })} rows={3} placeholder="Р/с, банк, БИК, юр. адрес" className="text-[12px] font-mono resize-none" />
      </Fold>

      {/* ── Служебное: трогают редко, но когда нужно — всё в одном месте ── */}
      <Fold title="Доступ и роль" status={serviceSummary} open={section === "service"}>
        <div className="grid sm:grid-cols-2 gap-2.5">
          {/* «Статус» здесь — только доступ к боту, не членство и не этап в клубе.
              Раньше поле называлось «Статус: Активен / Заблокирован», и его путали
              с выходом из клуба */}
          <div>
            <label className="text-[11px] font-medium text-[#636366] block mb-1">Доступ к боту</label>
            <select value={form.status} onChange={e => setForm({ ...form, status: e.target.value })}
              disabled={form.stage === "left"}
              className="h-9 w-full rounded-xl border border-black/10 bg-white/80 px-3 text-[13px] text-[#111] focus:outline-none focus:ring-2 focus:ring-black/12 disabled:opacity-60">
              <option value="active">Открыт</option>
              <option value="blocked">Закрыт</option>
            </select>
            {form.stage === "left" && (
              <p className="text-[11px] text-[#86868b] mt-1">Человек вышел из клуба — доступ откроется, когда его вернут кнопкой «Вернуть в клуб» на карточке</p>
            )}
          </div>

          {/* Даты в клубе. createdAt для этого не годится: у импортированных
              карточек он у всех один — день импорта */}
          <div>
            <label className="text-[11px] font-medium text-[#636366] block mb-1">В клубе с</label>
            <Input type="date" value={form.joinedAt} onChange={e => setForm({ ...form, joinedAt: e.target.value })} />
          </div>

          {/* Сотрудники тоже сидят в боте, но это не резиденты: членство с них
              не спрашивают, и в списках клуба их нужно отличать. Модератор — наоборот,
              резидент: роль добавляет плашку, членство остаётся */}
          <div className="sm:col-span-2 flex gap-2">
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

          <div className="sm:col-span-2">
            <label className="text-[11px] font-medium text-[#636366] block mb-1">Telegram ID</label>
            <Input value={form.telegramId} onChange={e => setForm({ ...form, telegramId: e.target.value })} placeholder="если известен — необязательно" />
            <p className="text-[11px] text-[#86868b] mt-1">
              Заполнять не нужно: резидент нажмёт ссылку-приглашение из карточки или поделится в боте телефоном, и ID подставится сам.
            </p>
          </div>
        </div>
      </Fold>

      <div className="sm:col-span-2 flex justify-end gap-2 pt-1">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>Отмена</Button>
        <Button type="submit" size="sm" disabled={saving}>{saving ? "Сохранение…" : "Сохранить"}</Button>
      </div>
    </form>
  );
}

/** День рождения: свободный ввод, под полем — как панель его поняла */
function BirthdayField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const parsed = value.trim() ? parseBirthday(value) : null;
  const days = parsed ? daysUntilBirthday(parsed) : null;
  const age = parsed ? turningAge(parsed) : null;
  return (
    <div className="sm:col-span-2">
      <label className="text-[11px] font-medium text-[#636366] block mb-1">День рождения</label>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Input value={value} onChange={e => onChange(e.target.value)} placeholder="12.03.1985 или 12.03" className="sm:max-w-[200px]" inputMode="numeric" />
        {value.trim() && (parsed ? (
          <span className="text-[12px] text-[#3f3f44]">
            🎂 {formatBirthday(parsed)}
            {days !== null && <span className="text-[#6e6e73]"> · {whenText(days)}{age ? `, исполнится ${yearsText(age)}` : ""}</span>}
          </span>
        ) : (
          <span className="text-[12px] text-amber-700">Не понимаю дату — напишите как 12.03.1985</span>
        ))}
      </div>
    </div>
  );
}

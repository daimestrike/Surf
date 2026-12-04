"use client";

import { useEffect, useState } from "react";
import { PresaleBehavior } from "@/components/admin/presale-behavior";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { PageHelp } from "@/components/ui/page-help";
import { ImageField } from "@/components/ui/image-field";
import { RichText } from "@/components/ui/rich-text";
import { Tip } from "@/components/ui/tip";
import { NativeSelect } from "@/components/ui/native-select";
import { VideoNotePicker } from "@/components/admin/video-notes";
import { SCREEN_KINDS, kindInfo, isUniqueKind, BUTTON_ACTIONS, OPTION_ACTIONS, MAX_BUTTONS, MAX_OPTIONS, parseButtons, optionsFor, BRANCH_KINDS, parseShowIf, branchLabel, type ScreenButton, type AnswerOption, type ShowIf } from "@/lib/presale-shared";
import { htmlToPlain } from "@/lib/tg-html";
import { PERSON_FIELDS, FIELD_LABELS, type PersonAssist, type PersonField, type ScreenAssist } from "@/lib/presale-assist";
import {
  Plus, Trash2, Edit2, Eye, EyeOff, Loader2, ArrowUp, ArrowDown,
  Image as ImageIcon, Video, MessageSquare, X, Link2, GitBranch,
} from "lucide-react";
import { notify, ask, undoable } from "@/components/ui/feedback";
import { PageIcon } from "@/components/admin/page-icon";

interface Bot { id: string; displayName: string; username: string | null; modules: string[]; enabled: boolean }
interface Person {
  id: string; name: string; field: string; role: string; scale: string;
  competence: string; useful: string; photoUrl: string | null; order: number; isActive: boolean;
}
interface Screen {
  id: string; key: string; title: string; kind: string;
  text: string; buttonLabel: string; buttons: string;
  imageUrl: string | null; videoNoteId: string | null;
  answers: string; options: string; showIf: string; order: number; isActive: boolean;
}

const emptyPerson = { name: "", field: "", role: "", scale: "", competence: "", useful: "", photoUrl: "" };

export default function PresalePage() {
  const [bots, setBots] = useState<Bot[]>([]);
  const [botId, setBotId] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  const [screens, setScreens] = useState<Screen[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [editing, setEditing] = useState<Person | null>(null);
  const [form, setForm] = useState({ ...emptyPerson });
  const [saving, setSaving] = useState(false);
  const [openScreen, setOpenScreen] = useState<Screen | null>(null);
  const [adding, setAdding] = useState(false);

  const reasonOf = async (res: Response) => {
    try { const d = await res.json(); if (d?.error) return d.error; } catch {}
    return `HTTP ${res.status}`;
  };

  useEffect(() => {
    (async () => {
      const res = await fetch("/api/bots");
      if (!res.ok) { setError(`Не удалось загрузить ботов: ${await reasonOf(res)}`); setLoading(false); return; }
      const list: Bot[] = await res.json();
      // Воронка знакомства живёт у ботов продаж — клубный отвечает уже резидентам
      const sales = list.filter(b => b.modules.includes("sales"));
      setBots(sales);
      setBotId(prev => prev || sales[0]?.id || "");
      if (sales.length === 0) setLoading(false);
    })();
  }, []);

  const load = async (id: string) => {
    setLoading(true);
    const [pRes, sRes] = await Promise.all([
      fetch(`/api/presale/people?botId=${encodeURIComponent(id)}`),
      fetch(`/api/presale/screens?botId=${encodeURIComponent(id)}`),
    ]);
    if (!pRes.ok || !sRes.ok) {
      setError(`Не удалось загрузить воронку: ${await reasonOf(pRes.ok ? sRes : pRes)}`);
      setLoading(false);
      return;
    }
    setError("");
    setPeople(await pRes.json());
    setScreens(await sRes.json());
    setLoading(false);
  };

  useEffect(() => { if (botId) load(botId); }, [botId]);

  // ── Блоки воронки ──────────────────────────────────────────────────────────

  const patchScreen = async (id: string, data: Record<string, unknown>) => {
    const res = await fetch(`/api/presale/screens/${id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    });
    if (!res.ok) { notify(`Не удалось сохранить блок\n\n${await reasonOf(res)}`); return false; }
    await load(botId);
    return true;
  };

  const addScreen = async (kind: string) => {
    setAdding(false);
    const res = await fetch("/api/presale/screens", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ botId, kind }),
    });
    if (!res.ok) { notify(`Не удалось добавить блок\n\n${await reasonOf(res)}`); return; }
    const created: Screen = await res.json();
    await load(botId);
    // Пустой блок сам по себе бесполезен — сразу открываем на заполнение
    setOpenScreen(created);
  };

  const removeScreen = async (s: Screen) => {
    if (!await ask(`Удалить блок «${s.title}»? Человек в боте его больше не увидит.`)) return;
    const res = await fetch(`/api/presale/screens/${s.id}`, { method: "DELETE" });
    if (!res.ok) { notify(`Не удалось удалить\n\n${await reasonOf(res)}`); return; }
    load(botId);
  };

  /** Порядок отправляем списком: перестановка меняет позиции сразу у двух блоков */
  const moveScreen = async (index: number, dir: -1 | 1) => {
    const next = [...screens];
    const target = index + dir;
    if (!next[target]) return;
    [next[index], next[target]] = [next[target], next[index]];
    setScreens(next);
    const res = await fetch("/api/presale/screens", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botId, ids: next.map(s => s.id) }),
    });
    if (!res.ok) notify(`Не удалось изменить порядок\n\n${await reasonOf(res)}`);
    load(botId);
  };

  // ── Люди клуба ─────────────────────────────────────────────────────────────

  const savePerson = async () => {
    if (!form.name.trim()) { notify("Укажите имя"); return; }
    setSaving(true);
    const res = editing
      ? await fetch(`/api/presale/people/${editing.id}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form),
        })
      : await fetch("/api/presale/people", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, botId }),
        });
    setSaving(false);
    if (!res.ok) { notify(`Не удалось сохранить\n\n${await reasonOf(res)}`); return; }
    setEditing(null);
    setForm({ ...emptyPerson });
    setModalOpen(false);
    load(botId);
  };

  const patchPerson = async (id: string, data: Record<string, unknown>) => {
    const res = await fetch(`/api/presale/people/${id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    });
    if (!res.ok) { notify(`Не удалось изменить\n\n${await reasonOf(res)}`); return; }
    load(botId);
  };

  const removePerson = async (p: Person) => {
    undoable(`${p.name} убран из блока «Люди»`, {
      url: `/api/presale/people/${p.id}`,
      hide: () => setPeople(list => list.filter(x => x.id !== p.id)),
      restore: () => { load(botId); },
    });
  };

  /** Меняет местами с соседом — порядок карточек человек видит в боте */
  const move = async (index: number, dir: -1 | 1) => {
    const a = people[index], b = people[index + dir];
    if (!a || !b) return;
    await Promise.all([
      fetch(`/api/presale/people/${a.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ order: b.order }) }),
      fetch(`/api/presale/people/${b.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ order: a.order }) }),
    ]);
    load(botId);
  };

  const openNew = () => { setEditing(null); setForm({ ...emptyPerson }); setModalOpen(true); };
  const openEdit = (p: Person) => {
    setEditing(p);
    setForm({
      name: p.name, field: p.field, role: p.role, scale: p.scale,
      competence: p.competence, useful: p.useful, photoUrl: p.photoUrl ?? "",
    });
    setModalOpen(true);
  };
  const [modalOpen, setModalOpen] = useState(false);
  const closeModal = () => { setModalOpen(false); setEditing(null); };

  const activeCount = people.filter(p => p.isActive).length;
  const activeScreens = screens.filter(s => s.isActive).length;
  const takenKinds = screens.map(s => s.kind);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <PageIcon />
            <h1 className="page-title">Сценарий бота</h1>
            <PageHelp
              title="Воронка знакомства"
              description="Путь человека с рекламы: от первого экрана до приглашения на гостевую встречу. Идёт в боте продаж на /start."
              sections={[
                { icon: "🧱", title: "Блоки", body: "Воронка собирается из блоков. Нажмите на блок — откроется редактор: текст, картинка, видеокружок и подпись кнопки. Стрелками меняется порядок." },
                { icon: "➕", title: "Сколько угодно рассказов", body: "Блоков «Рассказ» можно добавить любое количество. Логические блоки — вопросы, «Люди», телефон и прощание — существуют в воронке в одном экземпляре." },
                { icon: "🌿", title: "Ветки сценария", body: "У блока есть «Кому показывать»: всем или только тем, кто ответил определённым образом на вопрос выше — например, только собственникам. Кнопка «дальше» пропускает блоки чужой ветки, поэтому собственник и топ-менеджер идут одним сценарием, но каждый видит свои блоки. Ветка видна в списке фиолетовой плашкой." },
                { icon: "👥", title: "Люди клуба", body: "Самый продающий блок: не «у нас много резидентов», а конкретные люди. Концепция рекомендует 6–8 человек разного масштаба и сфер." },
                { icon: "🔗", title: "Метки источника", body: "Ссылка вида t.me/бот?start=instagram_okt запишет метку в заявку — видно, откуда пришёл человек. Ссылка ?start=tariffs ведёт сразу к тарифам, минуя знакомство." },
                { icon: "📋", title: "Что собирает", body: "Роль, город, запрос, источник и то, до какого блока человек дошёл. Всё видно в разделе «Продажи» — менеджер начинает разговор не вслепую." },
              ]}
            />
          </div>
          <p className="text-[#545458] text-[13px] mt-0.5">
            {activeScreens} блоков в сценарии · {activeCount} человек в блоке «Люди»
          </p>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-100 rounded-xl px-4 py-3 text-[12px] text-red-600">{error}</div>
      )}

      {bots.length === 0 && !loading && (
        <div className="surface p-5 text-[13px] text-[#545458]">
          Нет ни одного бота продаж. Заведите его в разделе «Настройки ботов» и включите модуль «Продажи».
        </div>
      )}

      {bots.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {bots.map(b => (
            <button
              key={b.id}
              onClick={() => setBotId(b.id)}
              className={`px-3 py-1.5 rounded-full text-[12px] font-medium transition-colors ${
                b.id === botId ? "bg-[#1d1d1f] text-white" : "bg-black/[0.05] text-[#545458] hover:bg-black/[0.09]"
              }`}
            >
              {b.displayName}
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-[#a1a1a6]" />
        </div>
      ) : botId ? (
        <>
          <PresaleBehavior key={botId} botId={botId} />
          {/* Сценарий блоками. Раньше это была одна длинная лента полей: чтобы
              дойти до нужного экрана, приходилось прокручивать всю воронку */}
          <div className="surface overflow-hidden">
            <div className="surface-head">
              <p className="font-heading font-bold text-[13px] text-[#1d1d1f]">Сценарий</p>
              <span className="text-[11px] text-[#6e6e73]">блоки идут в том же порядке, в каком их видит человек</span>
            </div>

            <div className="p-3 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
              {screens.map((s, i) => (
                <ScreenCard
                  key={s.id}
                  screen={s}
                  screens={screens}
                  index={i}
                  total={screens.length}
                  onOpen={() => setOpenScreen(s)}
                  onMove={dir => moveScreen(i, dir)}
                  onToggle={() => patchScreen(s.id, { isActive: !s.isActive })}
                  onRemove={() => removeScreen(s)}
                />
              ))}

              <button
                onClick={() => setAdding(true)}
                className="rounded-2xl border border-dashed border-black/[0.13] min-h-[120px] flex flex-col items-center justify-center gap-1 text-[#6e6e73] hover:border-black/25 hover:text-[#1d1d1f] transition-colors"
              >
                <Plus className="h-5 w-5" />
                <span className="text-[13px] font-medium">Добавить блок</span>
              </button>
            </div>
          </div>

          {/* Люди клуба */}
          <div className="surface overflow-hidden">
            <div className="surface-head">
              <p className="font-heading font-bold text-[13px] text-[#1d1d1f]">Люди клуба</p>
              <div className="flex items-center gap-3">
                <span className="text-[11px] text-[#6e6e73]">концепция рекомендует 6–8 человек</span>
                <Button size="sm" onClick={openNew} className="gap-1.5">
                  <Plus className="h-3.5 w-3.5" />Добавить
                </Button>
              </div>
            </div>

            <div className="p-3 space-y-2">
              {people.length === 0 && (
                <p className="text-[13px] text-[#86868b] text-center py-8">
                  Пока никого. Это самый продающий блок — добавьте 6–8 резидентов.
                </p>
              )}

              {people.map((p, i) => (
                <div
                  key={p.id}
                  className={`flex items-start gap-3 rounded-2xl border border-black/[0.07] p-3 ${p.isActive ? "" : "opacity-55"}`}
                >
                  {p.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.photoUrl} alt="" className="w-14 h-14 rounded-[12px] object-cover shrink-0 bg-black/[0.04]" />
                  ) : (
                    <div className="w-14 h-14 rounded-[12px] shrink-0 bg-black/[0.05] flex items-center justify-center text-[16px] font-semibold text-[#a1a1a6]">
                      {p.name.trim()[0]?.toUpperCase() ?? "?"}
                    </div>
                  )}

                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-[14px] text-[#1d1d1f]">{p.name}</p>
                    <p className="text-[12px] text-[#6e6e73] mt-0.5">
                      {[p.field, p.role, p.scale].filter(Boolean).join(" · ") || "сфера не указана"}
                    </p>
                    {p.competence && <p className="text-[12px] text-[#3a3a3c] mt-1">Сильная сторона: {p.competence}</p>}
                    {p.useful && <p className="text-[12px] text-[#3a3a3c]">Чем полезен: {p.useful}</p>}
                    {!p.photoUrl && (
                      <p className="text-[11px] text-amber-600 mt-1">Без фотографии — концепция просит показывать лица</p>
                    )}
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <Tip text="Выше"><button onClick={() => move(i, -1)} disabled={i === 0}
                      className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/[0.05] disabled:opacity-25">
                      <ArrowUp className="h-3.5 w-3.5 text-[#545458]" /></button></Tip>
                    <Tip text="Ниже"><button onClick={() => move(i, 1)} disabled={i === people.length - 1}
                      className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/[0.05] disabled:opacity-25">
                      <ArrowDown className="h-3.5 w-3.5 text-[#545458]" /></button></Tip>
                    <Tip text={p.isActive ? "Скрыть в боте" : "Показывать в боте"}>
                      <button onClick={() => patchPerson(p.id, { isActive: !p.isActive })}
                        className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/[0.05]">
                        {p.isActive ? <Eye className="h-3.5 w-3.5 text-emerald-600" /> : <EyeOff className="h-3.5 w-3.5 text-[#86868b]" />}
                      </button></Tip>
                    <Tip text="Изменить"><button onClick={() => openEdit(p)}
                      className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/[0.05]">
                      <Edit2 className="h-3.5 w-3.5 text-[#545458]" /></button></Tip>
                    <Tip text="Убрать"><button onClick={() => removePerson(p)}
                      className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-red-50">
                      <Trash2 className="h-3.5 w-3.5 text-red-400" /></button></Tip>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      ) : null}

      {/* Выбор вида нового блока: логические экраны показываем занятыми, а не
          прячем — иначе непонятно, почему вопроса о городе нельзя добавить */}
      {adding && (
        <Modal open onClose={() => setAdding(false)} title="Новый блок" width="md">
          <div className="space-y-2">
            {SCREEN_KINDS.map(k => {
              const taken = isUniqueKind(k.kind) && takenKinds.includes(k.kind);
              return (
                <button
                  key={k.kind}
                  disabled={taken}
                  onClick={() => addScreen(k.kind)}
                  className="w-full text-left rounded-[12px] border border-black/[0.08] px-3.5 py-2.5 hover:border-black/25 transition-colors disabled:opacity-40 disabled:hover:border-black/[0.08]"
                >
                  <p className="text-[13px] font-medium text-[#1d1d1f]">
                    {k.label}
                    {taken && <span className="text-[11px] text-[#86868b] font-normal"> — уже в воронке</span>}
                  </p>
                  <p className="text-[12px] text-[#6e6e73] mt-0.5">{k.hint}</p>
                </button>
              );
            })}
          </div>
        </Modal>
      )}

      {openScreen && (
        <ScreenEditor
          key={openScreen.id}
          botId={botId}
          screen={openScreen}
          screens={screens}
          onClose={() => setOpenScreen(null)}
          onSave={async data => {
            const ok = await patchScreen(openScreen.id, data);
            if (ok) setOpenScreen(null);
          }}
        />
      )}

      {modalOpen && (
        <Modal open onClose={closeModal} title={editing ? `Изменить: ${editing.name}` : "Человек в блоке «Люди»"} width="lg">
          <div className="space-y-3">
            <Field label="Имя и фамилия *" value={form.name} onChange={v => setForm({ ...form, name: v })} />
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Сфера или компания" value={form.field} onChange={v => setForm({ ...form, field: v })} placeholder="Производство" />
              <Field label="Роль" value={form.role} onChange={v => setForm({ ...form, role: v })} placeholder="Собственник" />
            </div>
            <Field
              label="Масштаб" value={form.scale} onChange={v => setForm({ ...form, scale: v })}
              placeholder="Оставьте пустым, если показывать не готовы"
            />
            <Field label="Сильная компетенция" value={form.competence} onChange={v => setForm({ ...form, competence: v })} placeholder="операционная эффективность" />
            <Field label="Чем полезен окружению" value={form.useful} onChange={v => setForm({ ...form, useful: v })} placeholder="поможет выстроить процессы" />

            <PersonAssistPanel
              form={form}
              onApply={(field, value) => setForm(f => ({ ...f, [field]: value }))}
            />

            <div>
              <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Фотография</label>
              <ImageField
                value={form.photoUrl}
                onChange={url => setForm({ ...form, photoUrl: url })}
                onError={m => notify(m)}
                hint="Лицо человека — блок «Люди» ради этого и делается. JPG, PNG, WEBP или GIF, до 8 МБ."
              />
            </div>

            <p className="text-[12px] text-[#6e6e73]">
              Это витрина для людей вне клуба. Показывайте только то, на что резидент дал согласие.
            </p>

            <div className="flex gap-2 justify-end pt-1">
              <Button variant="outline" onClick={closeModal}>Отмена</Button>
              <Button onClick={savePerson} disabled={saving}>{saving ? "Сохраняем…" : "Сохранить"}</Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/**
 * AI-подсказка к карточке: оценка глазами человека вне клуба, слабые места и
 * готовые формулировки. Ничего не сохраняет само — каждое предложение
 * принимается отдельной кнопкой, чтобы менеджер оставался автором текста.
 */
function PersonAssistPanel({ form, onApply }: {
  form: typeof emptyPerson;
  onApply: (field: PersonField, value: string) => void;
}) {
  const [result, setResult] = useState<PersonAssist | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const filled = !!form.name.trim() || PERSON_FIELDS.some(f => form[f].trim());

  const run = async () => {
    setBusy(true); setError("");
    const res = await fetch("/api/presale/people/assist", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: form.name, ...Object.fromEntries(PERSON_FIELDS.map(f => [f, form[f]])) }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setError(data.error ?? "Не удалось получить оценку"); return; }
    setResult(data);
  };

  // Предложение, совпавшее с текущим текстом, уже принято — не показываем
  const pending = result
    ? PERSON_FIELDS.filter(f => result.suggestions[f] && result.suggestions[f] !== form[f].trim())
    : [];

  return (
    <div className="rounded-xl border border-dashed border-[#d1d1d6] p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="text-[12px] font-medium text-[#545458]">✨ Помощь AI</div>
        <Button size="sm" variant="outline" onClick={run} disabled={busy || !filled}>
          {busy ? "Оцениваем…" : result ? "Оценить ещё раз" : "Оценить карточку"}
        </Button>
      </div>

      {!result && !error && (
        <p className="text-[12px] text-[#6e6e73]">
          Оценит карточку глазами человека вне клуба, укажет слабые места и предложит формулировки. Факты не выдумывает — только переписывает ваше.
        </p>
      )}
      {error && <p className="text-[12px] text-red-600">{error}</p>}

      {result && (
        <>
          <AssistSummary score={result.score} verdict={result.verdict} issues={result.issues} />

          {pending.length > 0 ? (
            <div className="space-y-1.5">
              {pending.map(f => (
                <div key={f} className="flex items-start justify-between gap-2 rounded-lg bg-[#f5f5f7] px-2.5 py-2">
                  <div className="min-w-0">
                    <div className="text-[11px] text-[#6e6e73]">{FIELD_LABELS[f]}</div>
                    <div className="text-[13px] text-[#111]">{result.suggestions[f]}</div>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => onApply(f, result.suggestions[f]!)}>Принять</Button>
                </div>
              ))}
              {pending.length > 1 && (
                <button
                  type="button"
                  className="text-[12px] text-[#545458] hover:text-[#111] underline-offset-2 hover:underline"
                  onClick={() => pending.forEach(f => onApply(f, result.suggestions[f]!))}
                >
                  Принять все
                </button>
              )}
            </div>
          ) : (
            <p className="text-[12px] text-[#6e6e73]">Правок по формулировкам нет.</p>
          )}
        </>
      )}
    </div>
  );
}

/** Общая шапка AI-панелей: оценка и вердикт, слабые места */
function AssistSummary({ score, verdict, issues }: { score: number; verdict: string; issues: string[] }) {
  const tone = score >= 8 ? "text-emerald-700" : score >= 5 ? "text-amber-700" : "text-red-600";
  return (
    <>
      <div className="flex items-baseline gap-2">
        <span className={`text-[20px] font-semibold tabular-nums ${tone}`}>{score}<span className="text-[12px] text-[#6e6e73] font-normal">/10</span></span>
        <span className="text-[13px] text-[#3a3a3c]">{verdict}</span>
      </div>
      {issues.length > 0 && (
        <ul className="text-[12px] text-[#3a3a3c] space-y-0.5 list-disc pl-4">
          {issues.map((i, n) => <li key={n}>{i}</li>)}
        </ul>
      )}
    </>
  );
}

/**
 * AI-подсказка к тексту блока. Соседние блоки сервер берёт из базы, а текст —
 * из формы: менеджер оценивает то, что сейчас перед ним, а не сохранённое.
 */
function ScreenAssistPanel({ botId, screenId, draft, hasButton, onApplyText, onApplyButton }: {
  botId: string; screenId: string;
  draft: { title: string; text: string; buttonLabel: string };
  hasButton: boolean;
  onApplyText: (html: string) => void;
  onApplyButton: (label: string) => void;
}) {
  const [result, setResult] = useState<ScreenAssist | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async () => {
    setBusy(true); setError("");
    const res = await fetch("/api/presale/screens/assist", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botId, screenId, ...draft }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setError(data.error ?? "Не удалось получить оценку"); return; }
    setResult(data);
  };

  const textPending = !!result?.text && result.text !== draft.text.trim();
  const buttonPending = hasButton && !!result?.buttonLabel && result.buttonLabel !== draft.buttonLabel.trim();

  return (
    <div className="rounded-xl border border-dashed border-[#d1d1d6] p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="text-[12px] font-medium text-[#545458]">✨ Помощь AI</div>
        <Button size="sm" variant="outline" onClick={run} disabled={busy || !htmlToPlain(draft.text).trim()}>
          {busy ? "Оцениваем…" : result ? "Оценить ещё раз" : "Оценить текст"}
        </Button>
      </div>

      {!result && !error && (
        <p className="text-[12px] text-[#6e6e73]">
          Оценит экран как часть цепочки — с учётом того, что человек прочитал до этого и куда пойдёт дальше. Предложит более сильный текст и подпись кнопки.
        </p>
      )}
      {error && <p className="text-[12px] text-red-600">{error}</p>}

      {result && (
        <>
          <AssistSummary score={result.score} verdict={result.verdict} issues={result.issues} />

          {textPending && (
            <div className="rounded-lg bg-[#f5f5f7] px-2.5 py-2 space-y-1.5">
              <div className="text-[11px] text-[#6e6e73]">Предложенный текст</div>
              <div className="text-[13px] text-[#111] whitespace-pre-wrap">{htmlToPlain(result.text)}</div>
              <div className="flex justify-end">
                <Button size="sm" variant="ghost" onClick={() => onApplyText(result.text)}>Заменить текст</Button>
              </div>
            </div>
          )}

          {buttonPending && (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-[#f5f5f7] px-2.5 py-2">
              <div className="min-w-0">
                <div className="text-[11px] text-[#6e6e73]">Подпись кнопки</div>
                <div className="text-[13px] text-[#111]">{result.buttonLabel}</div>
              </div>
              <Button size="sm" variant="ghost" onClick={() => onApplyButton(result.buttonLabel)}>Принять</Button>
            </div>
          )}

          {!textPending && !buttonPending && (
            <p className="text-[12px] text-[#6e6e73]">Правок по формулировкам нет.</p>
          )}
        </>
      )}
    </div>
  );
}

function Field({ label, value, onChange, placeholder }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string;
}) {
  return (
    <div>
      <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">{label}</label>
      <Input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  );
}

/** Карточка блока в сценарии: что человек увидит и чем блок оснащён */
function ScreenCard({ screen, screens, index, total, onOpen, onMove, onToggle, onRemove }: {
  screen: Screen; screens: Screen[]; index: number; total: number;
  onOpen: () => void; onMove: (dir: -1 | 1) => void; onToggle: () => void; onRemove: () => void;
}) {
  const preview = htmlToPlain(screen.text).trim();
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  const branch = branchLabel(screen.showIf, screens);

  return (
    <div
      onClick={onOpen}
      className={`group rounded-2xl border border-black/[0.07] p-3 cursor-pointer hover:border-black/20 transition-colors flex flex-col ${
        screen.isActive ? "" : "opacity-55"
      }`}
    >
      <div className="flex items-start gap-2">
        <span className="w-5 h-5 rounded-full bg-black/[0.06] text-[11px] font-semibold text-[#545458] flex items-center justify-center shrink-0 mt-0.5">
          {index + 1}
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-[13px] font-medium text-[#1d1d1f] truncate">{screen.title}</p>
          <p className="text-[11px] text-[#6e6e73]">{kindInfo(screen.kind).label}</p>
          {/* Ветка — видно прямо в списке, кому достанется блок */}
          {branch && (
            <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-violet-50 text-violet-700 px-2 py-0.5 text-[11px] max-w-full">
              <GitBranch className="h-3 w-3 shrink-0" /><span className="truncate">{branch}</span>
            </p>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0 text-[#a1a1a6]">
          {screen.imageUrl && <Tip text="С картинкой"><ImageIcon className="h-3.5 w-3.5" /></Tip>}
          {screen.videoNoteId && <Tip text="С видеокружком"><Video className="h-3.5 w-3.5" /></Tip>}
        </div>
      </div>

      <p className="text-[12px] text-[#6e6e73] mt-2 line-clamp-3 flex-1">
        {preview || <span className="text-[#a1a1a6]">текста нет</span>}
      </p>

      {(() => {
        // Свои кнопки показываем все — по ним видно, куда блок ведёт
        const custom = parseButtons(screen.buttons);
        if (custom.length > 0) {
          return (
            <div className="mt-2 flex flex-wrap gap-1">
              {custom.map((b, i) => (
                <span key={i} className="inline-flex items-center gap-1 text-[11px] text-[#545458] bg-black/[0.04] rounded-full px-2 py-0.5">
                  {b.action === "url" ? <Link2 className="h-3 w-3" /> : <MessageSquare className="h-3 w-3" />}
                  {b.text}
                </span>
              ))}
            </div>
          );
        }
        return screen.buttonLabel ? (
          <p className="mt-2 inline-flex items-center gap-1 text-[11px] text-[#545458] bg-black/[0.04] rounded-full px-2 py-0.5 self-start">
            <MessageSquare className="h-3 w-3" />{screen.buttonLabel}
          </p>
        ) : null;
      })()}

      <div className="flex items-center gap-0.5 mt-2 pt-2 border-t border-black/[0.05]" onClick={stop}>
        <Tip text="Раньше"><button onClick={() => onMove(-1)} disabled={index === 0}
          className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/[0.05] disabled:opacity-25">
          <ArrowUp className="h-3.5 w-3.5 text-[#545458]" /></button></Tip>
        <Tip text="Позже"><button onClick={() => onMove(1)} disabled={index === total - 1}
          className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/[0.05] disabled:opacity-25">
          <ArrowDown className="h-3.5 w-3.5 text-[#545458]" /></button></Tip>
        <Tip text={screen.isActive ? "Пропускать этот блок" : "Показывать в боте"}>
          <button onClick={onToggle} className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/[0.05]">
            {screen.isActive ? <Eye className="h-3.5 w-3.5 text-emerald-600" /> : <EyeOff className="h-3.5 w-3.5 text-[#86868b]" />}
          </button></Tip>
        <div className="flex-1" />
        <Tip text="Удалить блок"><button onClick={onRemove}
          className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-red-50">
          <Trash2 className="h-3.5 w-3.5 text-red-400" /></button></Tip>
      </div>
    </div>
  );
}

/**
 * Редактор блока.
 *
 * Правку держим локально и отправляем по кнопке: сохранять на каждое нажатие
 * клавиши — значит слать десятки запросов на одну фразу.
 */
function ScreenEditor({ botId, screen, screens, onClose, onSave }: {
  botId: string; screen: Screen; screens: Screen[];
  onClose: () => void; onSave: (data: Record<string, unknown>) => Promise<void>;
}) {
  const [title, setTitle] = useState(screen.title);
  const [text, setText] = useState(screen.text);
  const [buttonLabel, setButtonLabel] = useState(screen.buttonLabel);
  const [buttons, setButtons] = useState<ScreenButton[]>(() => parseButtons(screen.buttons));
  const [imageUrl, setImageUrl] = useState(screen.imageUrl ?? "");
  const [videoNoteId, setVideoNoteId] = useState(screen.videoNoteId ?? "");
  const [options, setOptions] = useState<AnswerOption[]>(() => optionsFor(screen));
  const [showIf, setShowIf] = useState<ShowIf | null>(() => parseShowIf(screen.showIf));
  const [busy, setBusy] = useState(false);
  // Телефон и «готово» видят все: без них заявка не дойдёт до менеджера
  const canBranch = screen.kind !== "phone" && screen.kind !== "done";

  const info = kindInfo(screen.kind);
  const isQuestion = screen.kind === "role" || screen.kind === "city" || screen.kind === "request";
  // У вопроса кнопку «дальше» подписывает не он сам, а его ответы
  const hasButton = screen.kind === "message" || screen.kind === "people" || screen.kind === "request";

  const submit = async () => {
    setBusy(true);
    await onSave({
      title, text, buttonLabel, buttons, imageUrl, videoNoteId,
      ...(isQuestion ? { options } : {}),
      ...(canBranch ? { showIf } : {}),
    });
    setBusy(false);
  };

  return (
    <Modal open onClose={onClose} title={`Блок: ${screen.title}`} width="lg">
      <div className="space-y-3.5">
        {/* Тип блока — плашкой, а не строкой: его нельзя поменять, это справка */}
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center rounded-full bg-black/[0.05] px-2.5 py-1 text-[11px] font-medium text-[#3a3a3c]">
            {info.label}
          </span>
          <span className="text-[12px] text-[#6e6e73]">{info.hint}</span>
        </div>

        <Field label="Название блока — только для панели" value={title} onChange={setTitle} />

        {/* Что видит человек: текст, картинка, кружок — одной секцией.
            Порядок как в Telegram: сначала уходит кружок, потом картинка с текстом */}
        <EditorSection title="Содержимое" hint="В таком порядке человек это и увидит">
          <div>
            <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Видеокружок перед текстом</label>
            <VideoNotePicker botId={botId} value={videoNoteId} onChange={setVideoNoteId} />
          </div>

          <div>
            <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Картинка</label>
            <ImageField
              value={imageUrl}
              onChange={setImageUrl}
              onError={m => notify(m)}
              hint="Уйдёт вместе с текстом, картинкой над сообщением. JPG, PNG, WEBP или GIF, до 8 МБ."
            />
          </div>

          <div>
            <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Текст</label>
            <RichText value={text} onChange={setText} rows={8} placeholder="Что человек прочитает на этом экране" />
          </div>

          <ScreenAssistPanel
            botId={botId}
            screenId={screen.id}
            draft={{ title, text, buttonLabel }}
            hasButton={hasButton && buttons.length === 0}
            onApplyText={setText}
            onApplyButton={setButtonLabel}
          />
        </EditorSection>

        {isQuestion && (
          <OptionsEditor
            options={options}
            onChange={setOptions}
            withAnswers={screen.kind === "request"}
            screens={screens.filter(s => s.id !== screen.id)}
          />
        )}

        {hasButton && (
          <ButtonsEditor
            buttons={buttons}
            onChange={setButtons}
            fallbackLabel={buttonLabel}
            onFallbackChange={setButtonLabel}
            screens={screens.filter(s => s.id !== screen.id)}
          />
        )}

        {canBranch && <BranchEditor screen={screen} screens={screens} value={showIf} onChange={setShowIf} />}

        {screen.kind === "people" && (
          <div className="rounded-xl border border-dashed border-black/[0.12] px-3 py-2.5 text-[12px] text-[#6e6e73]">
            Карточки резидентов бот возьмёт из блока «Люди клуба» ниже на этой странице.
          </div>
        )}

        <div className="flex gap-2 justify-end pt-3 border-t border-black/[0.06]">
          <Button variant="outline" onClick={onClose}>Отмена</Button>
          <Button onClick={submit} disabled={busy}>{busy ? "Сохраняем…" : "Сохранить"}</Button>
        </div>
      </div>
    </Modal>
  );
}


/**
 * Ветка блока: кому его показывать.
 *
 * Выбирается вопрос, стоящий раньше блока, и варианты ответа. Собственник и
 * топ-менеджер идут одним сценарием, но «дальше» показывает каждому свои блоки.
 */
function BranchEditor({ screen, screens, value, onChange }: {
  screen: Screen; screens: Screen[]; value: ShowIf | null; onChange: (v: ShowIf | null) => void;
}) {
  // Ветвиться можно только по вопросу, который человек уже прошёл
  const questions = screens.filter(s => BRANCH_KINDS.some(b => b.kind === s.kind) && s.id !== screen.id && s.order < screen.order);
  const question = value ? screens.find(s => s.kind === value.kind) : undefined;
  const options = question ? optionsFor(question) : [];
  const late = !!question && question.order >= screen.order;

  const toggle = (key: string) => {
    if (!value) return;
    const keys = value.keys.includes(key) ? value.keys.filter(k => k !== key) : [...value.keys, key];
    onChange({ ...value, keys });
  };

  return (
    <EditorSection title="Кому показывать" hint="Свои блоки для собственников и для топ-менеджеров: «дальше» пропускает блоки чужой ветки">
      <NativeSelect className="w-full" value={value?.kind ?? ""}
        onChange={e => {
          const kind = e.target.value as ShowIf["kind"] | "";
          onChange(kind ? { kind, keys: [] } : null);
        }}>
        <option value="">Всем</option>
        {questions.map(q => {
          const b = BRANCH_KINDS.find(x => x.kind === q.kind)!;
          return <option key={q.id} value={q.kind}>Только ответившим на «{q.title}» ({b.label.toLowerCase()})…</option>;
        })}
        {/* Вопрос переставили ниже блока — условие показываем, чтобы его можно было снять */}
        {value && !questions.some(q => q.kind === value.kind) && <option value={value.kind}>По вопросу ниже этого блока — уберите условие</option>}
      </NativeSelect>

      {questions.length === 0 && !value && (
        <p className="text-[11px] text-[#86868b]">Ветвиться можно по вопросу о роли, городе или запросе, который стоит раньше этого блока.</p>
      )}

      {value && question && (
        <div className="space-y-1.5">
          <p className="text-[12px] text-[#545458]">Блок увидят те, кто выбрал:</p>
          <div className="flex flex-wrap gap-1.5">
            {options.map(o => {
              const on = value.keys.includes(o.key);
              return (
                <button key={o.key} type="button" onClick={() => toggle(o.key)}
                  className={`h-8 px-3 rounded-lg text-[12px] border transition-colors ${on ? "bg-[#1d1d1f] text-white border-[#1d1d1f]" : "bg-white border-black/10 text-[#333] hover:border-black/25"}`}>
                  {o.label}
                </button>
              );
            })}
          </div>
          {value.keys.length === 0 && <p className="text-[11px] text-amber-700">Отметьте хотя бы один вариант — иначе условие не сохранится и блок увидят все.</p>}
          {late && <p className="text-[11px] text-amber-700">Вопрос стоит ниже этого блока — переставьте его выше, иначе блок никто не увидит.</p>}
        </div>
      )}
    </EditorSection>
  );
}

/**
 * Оболочка строки в редакторах кнопок и вариантов: номер и стрелки слева,
 * содержимое посередине, «убрать» справа. Одна на оба редактора, чтобы кнопки
 * и варианты ответа выглядели одинаково — раньше каждый был свёрстан по-своему.
 */
function EditableRow({ index, total, onMove, onRemove, removeHint, removeDisabled, children }: {
  index: number; total: number;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
  removeHint: string;
  removeDisabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="group flex gap-2.5 rounded-xl bg-white border border-black/[0.07] p-2.5 hover:border-black/[0.14] transition-colors">
      {/* Номер — по нему видно порядок в Telegram; стрелки появляются при наведении */}
      <div className="flex flex-col items-center gap-0.5 shrink-0 w-7">
        <span className="w-6 h-6 rounded-full bg-black/[0.05] text-[11px] font-semibold text-[#545458] flex items-center justify-center">
          {index + 1}
        </span>
        <div className="flex flex-col opacity-40 group-hover:opacity-100 transition-opacity">
          <button type="button" onClick={() => onMove(-1)} disabled={index === 0}
            className="w-6 h-5 flex items-center justify-center rounded hover:bg-black/[0.06] disabled:opacity-20" title="Выше">
            <ArrowUp className="h-3 w-3 text-[#545458]" />
          </button>
          <button type="button" onClick={() => onMove(1)} disabled={index === total - 1}
            className="w-6 h-5 flex items-center justify-center rounded hover:bg-black/[0.06] disabled:opacity-20" title="Ниже">
            <ArrowDown className="h-3 w-3 text-[#545458]" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-w-0 space-y-2">{children}</div>

      <Tip text={removeHint}>
        <button type="button" onClick={onRemove} disabled={removeDisabled}
          className="w-7 h-7 flex items-center justify-center rounded-lg text-[#a1a1a6] hover:text-red-500 hover:bg-red-50 shrink-0 disabled:opacity-25 disabled:hover:bg-transparent disabled:hover:text-[#a1a1a6] transition-colors">
          <X className="h-3.5 w-3.5" />
        </button>
      </Tip>
    </div>
  );
}

/** Заголовок секции редактора: название, счётчик, подсказка */
function EditorSection({ title, count, max, hint, children }: {
  title: string; count?: number; max?: number; hint?: string; children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-black/[0.07] bg-black/[0.015] p-3 space-y-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-[#1d1d1f]">{title}</p>
          {hint && <p className="text-[11px] text-[#6e6e73] mt-0.5">{hint}</p>}
        </div>
        {count !== undefined && max !== undefined && (
          <span className={`text-[11px] shrink-0 ${count >= max ? "text-amber-600" : "text-[#86868b]"}`}>{count} из {max}</span>
        )}
      </div>
      {children}
    </div>
  );
}

/** Кнопка «добавить …» под списком — одна на оба редактора */
function AddRowButton({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[12px] font-medium text-[#1d1d1f] border border-dashed border-black/[0.15] hover:border-black/30 hover:bg-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
    >
      <Plus className="h-3.5 w-3.5" />{children}
    </button>
  );
}

/**
 * Кнопки под блоком.
 *
 * Раньше у блока была одна кнопка «дальше» с подписью. Теперь их можно
 * добавить сколько нужно, и у каждой своё действие: следующий блок, конкретный
 * блок, просьба телефона или ссылка наружу. Пока список пуст — работает прежняя
 * одиночная кнопка, чтобы уже настроенные блоки не изменились сами собой.
 */
function ButtonsEditor({ buttons, onChange, fallbackLabel, onFallbackChange, screens }: {
  buttons: ScreenButton[];
  onChange: (b: ScreenButton[]) => void;
  fallbackLabel: string;
  onFallbackChange: (v: string) => void;
  /** Куда может вести кнопка «к блоку» — все блоки, кроме текущего */
  screens: Screen[];
}) {
  const update = (i: number, patch: Partial<ScreenButton>) =>
    onChange(buttons.map((b, k) => (k === i ? { ...b, ...patch } : b)));
  const remove = (i: number) => onChange(buttons.filter((_, k) => k !== i));
  const add = () => onChange([...buttons, { text: "", action: "next" }]);
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (!buttons[j]) return;
    const next = [...buttons];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    <EditorSection
      title="Кнопки под блоком"
      count={buttons.length}
      max={MAX_BUTTONS}
      hint={buttons.length ? "Каждая кнопка — отдельной строкой в Telegram, в этом порядке" : undefined}
    >
      {buttons.length === 0 ? (
        <div className="space-y-1.5">
          <label className="text-[12px] font-medium text-[#545458] block">Подпись кнопки «дальше»</label>
          <Input value={fallbackLabel} onChange={e => onFallbackChange(e.target.value)} placeholder="Дальше →" />
          <p className="text-[11px] text-[#86868b]">
            Одна кнопка к следующему блоку. Пусто — кнопки не будет, и воронка здесь остановится.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {buttons.map((b, i) => (
            <EditableRow
              key={i} index={i} total={buttons.length}
              onMove={dir => move(i, dir)} onRemove={() => remove(i)} removeHint="Убрать кнопку"
            >
              <div className="grid gap-2 sm:grid-cols-[1fr_170px]">
                <Input
                  value={b.text}
                  onChange={e => update(i, { text: e.target.value })}
                  placeholder="Текст кнопки"
                  maxLength={40}
                />
                <NativeSelect
                  value={b.action}
                  onChange={e => update(i, { action: e.target.value as ScreenButton["action"], target: undefined })}
                >
                  {BUTTON_ACTIONS.map(a => <option key={a.action} value={a.action}>{a.label}</option>)}
                </NativeSelect>
              </div>

              {b.action === "goto" && (
                <NativeSelect value={b.target ?? ""} onChange={e => update(i, { target: e.target.value })} className="w-full">
                  <option value="">— выберите блок —</option>
                  {screens.map(s => (
                    <option key={s.id} value={s.id}>{s.title}{s.isActive ? "" : " (выключен)"}</option>
                  ))}
                </NativeSelect>
              )}

              {b.action === "url" && (
                <div className="relative">
                  <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868b]" />
                  <Input value={b.target ?? ""} onChange={e => update(i, { target: e.target.value })} placeholder="https://…" className="pl-8" />
                </div>
              )}
            </EditableRow>
          ))}
        </div>
      )}

      <AddRowButton onClick={add} disabled={buttons.length >= MAX_BUTTONS}>
        {buttons.length === 0 ? "Свои кнопки вместо одной" : "Добавить кнопку"}
      </AddRowButton>
    </EditorSection>
  );
}

/**
 * Варианты ответа на вопрос.
 *
 * Раньше «Собственник / Топ-менеджер» и остальные варианты были зашиты в код.
 * Теперь их можно переписать, добавить или убрать — в заявку уходит подпись
 * варианта, и менеджер видит в карточке ровно то, что человек нажал.
 * У каждого варианта своё «куда дальше» — так сценарий ветвится по ответу.
 * У вопроса о запросе к варианту прилагается ответ бота.
 */
function OptionsEditor({ options, onChange, withAnswers, screens }: {
  options: AnswerOption[];
  onChange: (o: AnswerOption[]) => void;
  withAnswers: boolean;
  /** Куда может вести вариант «к блоку» — все блоки, кроме этого вопроса */
  screens: Screen[];
}) {
  const update = (i: number, patch: Partial<AnswerOption>) =>
    onChange(options.map((o, k) => (k === i ? { ...o, ...patch } : o)));
  const remove = (i: number) => onChange(options.filter((_, k) => k !== i));
  // Новому варианту нужен ключ, которого ещё нет: по нему бот узнаёт нажатие
  const add = () => {
    let n = options.length;
    while (options.some(o => o.key === `o${n}`)) n++;
    onChange([...options, { key: `o${n}`, label: "", ...(withAnswers ? { answer: "" } : {}) }]);
  };
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (!options[j]) return;
    const next = [...options];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    <EditorSection
      title="Варианты ответа"
      count={options.length}
      max={MAX_OPTIONS}
      hint="Ответ уходит в заявку, затем бот идёт туда, куда ведёт вариант"
    >
      <div className="space-y-2">
        {options.map((o, i) => (
          <EditableRow
            key={o.key} index={i} total={options.length}
            onMove={dir => move(i, dir)} onRemove={() => remove(i)}
            removeHint={options.length <= 2 ? "Минимум два варианта" : "Убрать вариант"}
            removeDisabled={options.length <= 2}
          >
            {/* Текст кнопки и «куда ведёт» — в одну строку: это одно решение, а не два */}
            <div className={`grid gap-2 ${o.action === "goto" ? "sm:grid-cols-[1fr_170px_1fr]" : "sm:grid-cols-[1fr_170px]"}`}>
              <Input
                value={o.label}
                onChange={e => update(i, { label: e.target.value })}
                placeholder="Текст на кнопке"
                maxLength={40}
              />
              <NativeSelect
                value={o.action ?? "next"}
                onChange={e => update(i, { action: e.target.value as AnswerOption["action"], target: undefined })}
                title="Куда ведёт нажатие"
              >
                {OPTION_ACTIONS.map(a => <option key={a.action} value={a.action}>{a.label}</option>)}
              </NativeSelect>
              {o.action === "goto" && (
                <NativeSelect value={o.target ?? ""} onChange={e => update(i, { target: e.target.value })}>
                  <option value="">— выберите блок —</option>
                  {screens.map(s => (
                    <option key={s.id} value={s.id}>{s.title}{s.isActive ? "" : " (выключен)"}</option>
                  ))}
                </NativeSelect>
              )}
            </div>

            {withAnswers && (
              <div>
                <label className="text-[11px] font-medium text-[#6e6e73] mb-1 block">Ответ бота на этот вариант</label>
                <RichText
                  value={o.answer ?? ""}
                  onChange={v => update(i, { answer: v })}
                  rows={3}
                  placeholder="Пусто — бот молча перейдёт дальше"
                />
              </div>
            )}
          </EditableRow>
        ))}
      </div>

      <AddRowButton onClick={add} disabled={options.length >= MAX_OPTIONS}>Добавить вариант</AddRowButton>
    </EditorSection>
  );
}

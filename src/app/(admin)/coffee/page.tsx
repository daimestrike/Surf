"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { PageHelp } from "@/components/ui/page-help";
import { ResidentPicker, type PickableResident } from "@/components/admin/resident-picker";
import { Coffee, Sparkles, Check, X, AlertTriangle, Users, Send, Trash2, Star, UserPlus, Handshake } from "lucide-react";
import { undoable } from "@/components/ui/feedback";
import { PageIcon } from "@/components/admin/page-icon";

interface Side {
  id: string;
  name: string;
  username: string | null;
  bizField: string | null;
}

interface Match {
  id: string;
  status: string;
  reason: string;
  introA: string;
  introB: string;
  createdAt: string;
  introducedAt: string | null;
  rating: number | null;
  ratingNote: string;
  a: Side;
  b: Side;
}

interface Resident {
  id: string;
  name: string;
  username: string | null;
  phone: string | null;
  bizField: string | null;
  mmGroup: string | null;
  inNetworking: boolean;
  /** Заходил ли в бота: если нет — знакомство передаёт менеджер */
  inBot: boolean;
}

interface Participant {
  id: string;
  name: string;
  username: string | null;
  bizField: string | null;
  interest: string | null;
  hasProfile: boolean;
  joinedAt: string;
}

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`surface ${className}`}>
      {children}
    </div>
  );
}

function InfoBox({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-black/[0.03] border border-black/[0.06] rounded-xl px-4 py-3 text-[12px] text-[#4a4a4f] leading-relaxed">
      {children}
    </div>
  );
}

export default function CoffeePage() {
  const [matches, setMatches] = useState<Match[]>([]);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [freeCount, setFreeCount] = useState(0);
  const [residents, setResidents] = useState<Resident[]>([]);
  /**
   * Резиденты в формате выбора: имя разбираем обратно, подсказка — про анкету
   * и про бота. Тех, кто в бота не заходил, выбрать можно: менеджер знакомит их
   * лично, а текст знакомства всё равно готовится
   */
  const pickable = useMemo<PickableResident[]>(() => residents.map(r => {
    const [firstName, ...rest] = r.name.split(" ");
    const hints = [r.inBot ? "" : "не в боте", r.inNetworking ? "" : "не в нетворкинге"].filter(Boolean);
    return {
      id: r.id, firstName, lastName: rest.join(" ") || null, username: r.username, phone: r.phone,
      bizField: r.bizField, hint: hints.join(" · ") || undefined,
    };
  }), [residents]);
  // Ручной подбор: менеджер знает людей лучше модели
  const [manualOpen, setManualOpen] = useState(false);
  const [manualA, setManualA] = useState("");
  const [manualB, setManualB] = useState("");
  const [manualReason, setManualReason] = useState("");
  const [manualBusy, setManualBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [matching, setMatching] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  /** Правки текстов знакомства до отправки */
  const [edits, setEdits] = useState<Record<string, { introA: string; introB: string }>>({});
  /** Комментарий менеджера к оценке — до нажатия на звезду */
  const [notes, setNotes] = useState<Record<string, string>>({});

  const reasonOf = async (res: Response): Promise<string> => {
    try {
      const d = await res.json();
      if (d?.error) return d.error;
    } catch { /* тело не JSON */ }
    return `HTTP ${res.status}`;
  };

  const load = useCallback(async () => {
    const res = await fetch("/api/coffee");
    if (!res.ok) { setMsg({ ok: false, text: await reasonOf(res) }); setLoading(false); return; }
    const d = await res.json();
    setMatches(d.matches);
    setParticipants(d.participants);
    setFreeCount(d.freeCount);
    setResidents(d.residents ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const runMatching = async () => {
    setMatching(true);
    setMsg(null);
    const res = await fetch("/api/coffee", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    if (!res.ok) { setMsg({ ok: false, text: await reasonOf(res) }); setMatching(false); return; }
    const d = await res.json();
    setMsg({
      ok: d.created > 0,
      text: d.created > 0
        ? `Предложено пар: ${d.created}. Проверьте и нажмите «Знакомить».`
        : d.note || "Подходящих пар не нашлось.",
    });
    await load();
    setMatching(false);
  };

  /**
   * Пара, собранная менеджером. Обычно тексты знакомства готовит модель, но
   * если люди уже знакомы — пара заводится сразу закрытой, без текстов и без
   * единого сообщения: такое нужно, чтобы учесть встречу, которая случилась
   * мимо бота, и поставить ей оценку
   */
  const createManual = async (alreadyMet = false) => {
    setManualBusy(true);
    setMsg(null);
    const res = await fetch("/api/coffee", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ aUserId: manualA, bUserId: manualB, reason: manualReason, alreadyMet }),
    });
    if (!res.ok) { setMsg({ ok: false, text: await reasonOf(res) }); setManualBusy(false); return; }

    const d = await res.json();
    const p = d.pairs?.[0];
    setMsg({
      ok: true,
      text: alreadyMet
        ? `Записано: ${p?.aName} и ${p?.bName} уже знакомы. Людям ничего не ушло — поставьте оценку в списке ниже.`
        : `Пара составлена: ${p?.aName} и ${p?.bName}. Проверьте тексты и нажмите «Знакомить».${d.note ? " " + d.note : ""}`,
    });
    setManualOpen(false); setManualA(""); setManualB(""); setManualReason("");
    await load();
    setManualBusy(false);
  };

  const decide = async (m: Match, action: "introduce" | "decline" | "reopen" | "introduce_manual") => {
    setBusyId(m.id);
    setMsg(null);
    const edit = edits[m.id];
    const res = await fetch(`/api/coffee/${m.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...(action === "introduce" && edit ? edit : {}) }),
    });
    if (!res.ok) { setMsg({ ok: false, text: await reasonOf(res) }); setBusyId(""); return; }

    const d = await res.json();
    if (action === "introduce") {
      setMsg(d.deliveredA && d.deliveredB
        ? { ok: true, text: `Знакомство отправлено обоим: ${m.a.name} и ${m.b.name}` }
        : { ok: false, text: `Дошло не всем. ${m.a.name}: ${d.deliveredA ? "ок" : d.errorA}. ${m.b.name}: ${d.deliveredB ? "ок" : d.errorB}` });
    }
    if (action === "introduce_manual") {
      setMsg({ ok: true, text: `Отмечено: ${m.a.name} и ${m.b.name} познакомились. Сообщений никому не ушло — можно поставить оценку.` });
    }
    await load();
    setBusyId("");
  };

  /** Оценка пары. Уходит примером в промт следующего подбора */
  const rate = async (m: Match, rating: number) => {
    setBusyId(m.id);
    const res = await fetch(`/api/coffee/${m.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "rate", rating, ratingNote: notes[m.id] ?? m.ratingNote ?? "" }),
    });
    if (!res.ok) { setMsg({ ok: false, text: await reasonOf(res) }); setBusyId(""); return; }
    await load();
    setBusyId("");
  };

  const removeMatch = async (m: Match) => {
    undoable(`Пара ${m.a.name} — ${m.b.name} убрана`, {
      url: `/api/coffee/${m.id}`,
      hide: () => setMatches(list => list.filter(x => x.id !== m.id)),
      restore: () => { void load(); },
    });
  };

  const proposed = matches.filter(m => m.status === "proposed");
  const introduced = matches.filter(m => m.status === "introduced" || m.status === "done");

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <PageIcon />
            <h1 className="page-title">Квантум Кофе</h1>
            <PageHelp
              title="Квантум Кофе"
              description="Подбор пар резидентов для встреч за кофе — по анкетам и по тому, кого человек ищет прямо сейчас."
              sections={[
                { icon: "☕️", title: "Как это работает", body: "Резидент нажимает «Квантум Кофе» в боте и пишет, кто ему сейчас нужен. Модель читает анкеты участников и предлагает пары. Вы видите обоснование и точные тексты, которые получат люди. Пока вы не нажали «Знакомить» — резидентам не уходит ничего." },
                { icon: "🖐", title: "Пара вручную", body: "Блок «Составить пару самому»: выбираете двоих из списка, а тексты знакомства всё равно готовит модель по их анкетам. Можно свести и тех, кто в нетворкинг не записывался — панель об этом предупредит." },
                { icon: "🔒", title: "Внутренние пометки", body: "Пометки о резидентах («возможный партнёр») модель учитывает при подборе, и они видны вам в обосновании. В тексты знакомств они не попадают: эти тексты собираются отдельным запросом, которому пометки не передаются вовсе." },
                { icon: "⭐️", title: "Оценки", body: "После встречи поставьте паре звёзды и коротко напишите, чем она удалась или нет. Это не отчётность: удачные и неудачные пары уходят примерами в промт следующего подбора, и модель постепенно подстраивается под клуб." },
                { icon: "🔁", title: "Повторы", body: "Одну и ту же пару система не предложит дважды — все собранные пары запоминаются. После отправленного знакомства оба сразу возвращаются в подбор, ждать не нужно. Резидентов из одной группы мастермайнда модель по возможности разводит: они и так видятся каждую неделю." },
                { icon: "📝", title: "Анкеты", body: "Направление бизнеса, описание и рассказ о резиденте редактируются в карточке на странице «Резиденты». Там же виден фильтр «Без анкеты» — у кого её нет, тому пара подберётся грубее." },
              ]}
            />
          </div>
          <p className="text-[12px] text-[#6e6e73] mt-0.5">
            Подбор пар для встреч резидентов — по анкетам и по тому, кого человек ищет
          </p>
        </div>
        <Button onClick={runMatching} disabled={matching || freeCount < 2} className="gap-2 shrink-0">
          {matching
            ? <div className="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
            : <Sparkles className="h-4 w-4" />}
          {matching ? "Подбираю…" : "Подобрать пары"}
        </Button>
      </div>

      {msg && (
        <div className={`flex items-start gap-2 rounded-xl px-4 py-3 text-[12px] ${
          msg.ok ? "bg-emerald-50 border border-emerald-100 text-emerald-700"
                 : "bg-red-50 border border-red-100 text-red-600"
        }`}>
          {msg.ok ? <Check className="h-3.5 w-3.5 shrink-0 mt-0.5" /> : <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />}
          <span className="flex-1">{msg.text}</span>
          <button onClick={() => setMsg(null)} className="opacity-50 hover:opacity-100"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <div className="w-6 h-6 rounded-full border-2 border-[#111] border-t-transparent animate-spin" />
        </div>
      ) : (
        <>
          {/* ── Пара вручную ── */}
          <Card>
            <div className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <UserPlus className="h-4 w-4 text-[#3f3f44]" />
                  <h2 className="font-semibold text-[14px] text-[#111]">Составить пару самому</h2>
                </div>
                {!manualOpen && (
                  <Button size="sm" variant="outline" onClick={() => setManualOpen(true)}>Выбрать двоих</Button>
                )}
              </div>

              {manualOpen && (
                <>
                  <InfoBox>
                    Выберите любых двух резидентов — тексты знакомства всё равно подготовит модель по их анкетам,
                    а вы их проверите и поправите. Пара попадёт в список ниже и уйдёт людям только после «Знакомить».
                  </InfoBox>

                  <div className="grid sm:grid-cols-2 gap-2.5">
                    {([["a", manualA, setManualA], ["b", manualB, setManualB]] as const).map(([key, val, set]) => (
                      <div key={key}>
                        <label className="text-[11px] font-medium text-[#636366] block mb-1">
                          {key === "a" ? "Первый резидент" : "Второй резидент"}
                        </label>
                        {/* Выпадающий список на девяносто человек не листался —
                            теперь печатаешь имя, и список сужается */}
                        <ResidentPicker
                          residents={pickable}
                          value={val}
                          onChange={id => set(id)}
                          exclude={[key === "a" ? manualB : manualA].filter(Boolean)}
                        />
                      </div>
                    ))}
                  </div>

                  <div>
                    <label className="text-[11px] font-medium text-[#636366] block mb-1">
                      Почему эта пара — для вас, резиденты не увидят
                    </label>
                    <Textarea
                      value={manualReason}
                      onChange={e => setManualReason(e.target.value)}
                      rows={2}
                      placeholder="Необязательно — например «оба искали подрядчика по логистике»"
                      className="text-[12px] resize-none"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button className="gap-2" disabled={!manualA || !manualB || manualBusy} onClick={() => createManual(false)}>
                      {manualBusy
                        ? <div className="w-3.5 h-3.5 rounded-full border-2 border-white border-t-transparent animate-spin" />
                        : <UserPlus className="h-3.5 w-3.5" />}
                      Составить пару
                    </Button>
                    {/* Встреча уже была — записываем факт, никого не трогаем */}
                    <Button
                      variant="outline" className="gap-2" disabled={!manualA || !manualB || manualBusy}
                      title="Записать знакомство, которое уже состоялось: сообщений не будет"
                      onClick={() => createManual(true)}
                    >
                      <Handshake className="h-3.5 w-3.5" />Уже знакомы
                    </Button>
                    <Button variant="outline" onClick={() => { setManualOpen(false); setManualA(""); setManualB(""); setManualReason(""); }}>
                      Отмена
                    </Button>
                  </div>
                </>
              )}
            </div>
          </Card>

          {/* ── Ждут решения ── */}
          <div className="space-y-2">
            <h2 className="font-semibold text-[15px] text-[#1d1d1f] flex items-center gap-2">
              <Coffee className="h-4 w-4 text-amber-600" />
              Ждут вашего решения
              {proposed.length > 0 && (
                <span className="ml-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 text-[11px] font-semibold">
                  {proposed.length}
                </span>
              )}
            </h2>

            {proposed.length === 0 ? (
              <Card>
                <div className="px-5 py-8 text-center">
                  <p className="text-[13px] text-[#636366]">Предложенных пар нет</p>
                  <p className="text-[12px] text-[#86868b] mt-1">
                    {freeCount >= 2
                      ? `Свободных участников: ${freeCount}. Нажмите «Подобрать пары».`
                      : "Нужно хотя бы двое свободных участников нетворкинга."}
                  </p>
                </div>
              </Card>
            ) : (
              proposed.map(m => {
                const edit = edits[m.id] ?? { introA: m.introA, introB: m.introB };
                return (
                  <Card key={m.id}>
                    <div className="p-4 space-y-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[14px] font-semibold text-[#111]">{m.a.name}</span>
                        <span className="text-[#86868b]">⟷</span>
                        <span className="text-[14px] font-semibold text-[#111]">{m.b.name}</span>
                      </div>

                      <div className="flex flex-wrap gap-3 text-[12px] text-[#6e6e73]">
                        {m.a.bizField && <span>{m.a.name.split(" ")[0]}: {m.a.bizField}</span>}
                        {m.b.bizField && <span>· {m.b.name.split(" ")[0]}: {m.b.bizField}</span>}
                      </div>

                      <div className="rounded-xl bg-black/[0.03] border border-black/[0.06] px-3.5 py-2.5">
                        <p className="text-[11px] font-medium text-[#636366] mb-1">Почему эта пара — для вас, резиденты не увидят</p>
                        <p className="text-[13px] text-[#444] leading-relaxed">{m.reason || "—"}</p>
                      </div>

                      <div className="grid sm:grid-cols-2 gap-2.5">
                        {([["introA", m.a, m.b], ["introB", m.b, m.a]] as const).map(([key, to, about]) => (
                          <div key={key}>
                            <label className="text-[11px] font-medium text-[#636366] block mb-1">
                              Что получит {to.name.split(" ")[0]} (про {about.name.split(" ")[0]})
                            </label>
                            <Textarea
                              value={edit[key]}
                              onChange={e => setEdits(s => ({ ...s, [m.id]: { ...edit, [key]: e.target.value } }))}
                              rows={4}
                              className="text-[12px] resize-none"
                              placeholder="Текст знакомства"
                            />
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button size="sm" className="gap-2" disabled={busyId === m.id} onClick={() => decide(m, "introduce")}>
                          {busyId === m.id
                            ? <div className="w-3.5 h-3.5 rounded-full border-2 border-white border-t-transparent animate-spin" />
                            : <Send className="h-3.5 w-3.5" />}
                          Знакомить
                        </Button>
                        <Button
                          size="sm" variant="outline" disabled={busyId === m.id}
                          title="Люди уже знакомы или вы свели их сами — ничего не отправляем"
                          onClick={() => decide(m, "introduce_manual")}
                        >
                          <Handshake className="h-3.5 w-3.5" />Познакомились без бота
                        </Button>
                        <Button size="sm" variant="outline" disabled={busyId === m.id} onClick={() => decide(m, "decline")}>
                          Не эта пара
                        </Button>
                        <button
                          onClick={() => removeMatch(m)}
                          title="Убрать из списка"
                          className="ml-auto p-1.5 rounded-lg text-[#a1a1a6] hover:text-red-600 hover:bg-red-50 transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </Card>
                );
              })
            )}
          </div>

          {/* ── Уже познакомлены ── */}
          {introduced.length > 0 && (
            <div className="space-y-2">
              <h2 className="font-semibold text-[15px] text-[#1d1d1f]">Познакомлены</h2>
              {introduced.map(m => (
                <Card key={m.id}>
                  <div className="p-4 space-y-2.5">
                    <div className="flex items-center gap-3 flex-wrap">
                      <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                      <span className="text-[13px] text-[#111]">{m.a.name} ⟷ {m.b.name}</span>
                      {m.introducedAt && (
                        <span className="text-[12px] text-[#86868b]">
                          {new Date(m.introducedAt).toLocaleString("ru-RU")}
                        </span>
                      )}
                      {/* Пустые тексты знакомства — пара закрыта мимо бота */}
                      {!m.introA && !m.introB && (
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-sky-50 text-sky-700">без бота</span>
                      )}
                      {m.status === "done" && (
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-black/[0.05] text-[#545458]">встреча прошла</span>
                      )}
                      {m.status !== "done" && (
                        <Button
                          size="sm" variant="outline" className="ml-auto"
                          disabled={busyId === m.id}
                          title="Отметить, что встреча состоялась"
                          onClick={() => decide(m, "reopen")}
                        >
                          Встреча прошла
                        </Button>
                      )}
                    </div>

                    {/* Оценка — не для отчётности: удачные и неудачные пары
                        уходят примерами в промт следующего подбора */}
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[12px] text-[#636366]">Как вам пара:</span>
                      {[1, 2, 3, 4, 5].map(n => (
                        <button
                          key={n}
                          type="button"
                          disabled={busyId === m.id}
                          onClick={() => rate(m, n)}
                          title={`${n} из 5`}
                          className="p-0.5 disabled:opacity-40"
                        >
                          <Star
                            className={`h-4 w-4 transition-colors ${
                              (m.rating ?? 0) >= n ? "text-amber-500 fill-amber-400" : "text-[#d8d8d8] hover:text-amber-300"
                            }`}
                          />
                        </button>
                      ))}
                      {m.rating && <span className="text-[12px] text-[#6e6e73]">{m.rating}/5</span>}
                    </div>

                    <Textarea
                      value={notes[m.id] ?? m.ratingNote ?? ""}
                      onChange={e => setNotes(s => ({ ...s, [m.id]: e.target.value }))}
                      rows={2}
                      placeholder="Чем пара удалась или не удалась — модель учтёт это в следующем подборе"
                      className="text-[12px] resize-none"
                    />
                  </div>
                </Card>
              ))}
            </div>
          )}

          {/* ── Участники ── */}
          <div className="space-y-2">
            <h2 className="font-semibold text-[15px] text-[#1d1d1f] flex items-center gap-2">
              <Users className="h-4 w-4 text-[#636366]" />
              В нетворкинге · {participants.length}
              {freeCount > 0 && <span className="text-[12px] font-normal text-[#6e6e73]">свободны: {freeCount}</span>}
            </h2>

            <Card>
              <div className="p-4 space-y-2">
                <InfoBox>
                  <p className="font-medium text-[#444] mb-1">Как это работает</p>
                  Резидент нажимает «Квантум Кофе» в боте и пишет, кто ему сейчас нужен. Модель читает анкеты
                  участников и предлагает пары — вы видите обоснование и точные тексты, которые получат люди.
                  <strong> Пока вы не нажали «Знакомить», резидентам ничего не уходит.</strong> Внутренние пометки
                  о резидентах видны только здесь и в тексты знакомств не попадают.
                </InfoBox>

                {participants.length === 0 ? (
                  <p className="text-[13px] text-[#6e6e73] text-center py-3">Пока никто не записался</p>
                ) : (
                  participants.map(p => (
                    <div key={p.id} className="flex items-start gap-3 rounded-xl border border-black/[0.06] bg-white/50 px-3 py-2.5">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[13px] font-medium text-[#111]">{p.name}</span>
                          {p.username && <span className="text-[12px] text-[#86868b]">@{p.username}</span>}
                          {!p.hasProfile && (
                            <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">анкета не заполнена</span>
                          )}
                        </div>
                        {p.bizField && <p className="text-[12px] text-[#6e6e73] mt-0.5">{p.bizField}</p>}
                        {p.interest && <p className="text-[12px] text-[#444] mt-1">Ищет: {p.interest}</p>}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

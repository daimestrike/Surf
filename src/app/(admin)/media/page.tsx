"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Plus, X, ExternalLink, ImageIcon, Trash2, Bot, BotOff, ImagePlus, Search } from "lucide-react";
import { matchesQuery } from "@/lib/task-refs";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/utils";
import { PageHelp } from "@/components/ui/page-help";
import { ImageField } from "@/components/ui/image-field";
import { Modal } from "@/components/ui/modal";
import { Tip } from "@/components/ui/tip";
import { notify, ask } from "@/components/ui/feedback";
import { PageIcon } from "@/components/admin/page-icon";

interface Photo {
  id: string; albumUrl: string; coverUrl: string | null; showInBot: boolean; createdAt: string;
  event: { id: string; title: string; date: string };
}

/**
 * Обложка альбома в сетке.
 *
 * Без обложки — спокойная плашка с иконкой: раньше она была единственным
 * вариантом, и все карточки выглядели одинаково серыми. Битую ссылку
 * отлавливаем и показываем ту же плашку, иначе в сетке зияла бы дыра.
 */
function AlbumCover({ url, title }: { url: string | null; title: string }) {
  const [broken, setBroken] = useState(false);

  if (url && !broken) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={`Обложка альбома «${title}»`}
        onError={() => setBroken(true)}
        className="absolute inset-0 w-full h-full object-cover"
      />
    );
  }

  return (
    <div className="absolute inset-0 bg-gradient-to-br from-black/4 to-black/8 flex items-center justify-center">
      <ImageIcon className="h-10 w-10 text-black/15" />
    </div>
  );
}
interface Event { id: string; title: string; date: string; isActive: boolean; }

/** Достаёт текст ошибки из ответа сервера */
async function reasonOf(res: Response): Promise<string> {
  try {
    const data = await res.json();
    if (data?.error) return data.error;
  } catch { /* тело не JSON */ }
  return `HTTP ${res.status}`;
}

/** Где лежат фото — по адресу ссылки: по этому слову тоже ищут */
function hostLabel(url: string): string {
  try {
    const h = new URL(url).hostname.replace(/^www\./, "");
    if (h.includes("yandex") || h.includes("disk.360")) return "Яндекс.Диск yandex";
    if (h.includes("google")) return "Google Drive гугл";
    if (h === "t.me" || h.includes("telegram")) return "Telegram телеграм";
    if (h.includes("cloud.mail")) return "Облако Mail.ru";
    return h;
  } catch { return ""; }
}

/**
 * Название мероприятия и дата словами и цифрами:
 * «12 октября 2026», «12.10.2026», «октябрь».
 */
function eventSearchText(event: { title: string; date: string }): string {
  const d = new Date(event.date);
  const tz = { timeZone: "Europe/Moscow" } as const;
  return [
    event.title,
    d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric", ...tz }),
    d.toLocaleDateString("ru-RU", { month: "long", ...tz }),
    d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", ...tz }),
  ].join(" ");
}

function searchText(p: Photo): string {
  return `${eventSearchText(p.event)} ${hostLabel(p.albumUrl)}`;
}

export default function MediaPage() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ eventId: "", albumUrl: "", coverUrl: "" });
  const [eventQuery, setEventQuery] = useState("");
  const matchingEvents = useMemo(() => events.filter(event => matchesQuery(eventSearchText(event), eventQuery)), [events, eventQuery]);
  // Сохраняем выбранное мероприятие, даже если новый запрос его не находит.
  const eventOptions = useMemo(() => events.filter(event => event.id === form.eventId || matchesQuery(eventSearchText(event), eventQuery)), [events, eventQuery, form.eventId]);
  const [toggling, setToggling] = useState<string | null>(null);
  const [error, setError] = useState("");
  // Альбом, которому меняем обложку, и её текущее значение в открытом окне
  const [coverEdit, setCoverEdit] = useState<Photo | null>(null);
  const [coverDraft, setCoverDraft] = useState("");
  const [savingCover, setSavingCover] = useState(false);

  const load = useCallback(async () => {
    // includeArchived: альбом добавляют после мероприятия, когда оно уже в архиве
    const [pRes, eRes] = await Promise.all([
      fetch("/api/media"),
      fetch("/api/events?includeArchived=1"),
    ]);
    if (!pRes.ok) { setError(`Не удалось загрузить медиатеку: ${await reasonOf(pRes)}`); setLoading(false); return; }
    setError("");
    setPhotos(await pRes.json());
    setEvents(eRes.ok ? await eRes.json() : []);
    setLoading(false);
  }, []);

  useEffect(() => {
    const frame = requestAnimationFrame(() => void load());
    return () => cancelAnimationFrame(frame);
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/media", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
    // Форму не закрываем при ошибке — иначе введённая ссылка пропадёт
    if (!res.ok) { notify(`Не удалось добавить альбом\n\n${await reasonOf(res)}`); return; }
    setShowForm(false);
    setForm({ eventId: "", albumUrl: "", coverUrl: "" });
    setEventQuery("");
    load();
  };

  const openCoverEdit = (photo: Photo) => {
    setCoverEdit(photo);
    setCoverDraft(photo.coverUrl ?? "");
  };

  const saveCover = async () => {
    if (!coverEdit) return;
    setSavingCover(true);
    const res = await fetch("/api/media", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: coverEdit.id, coverUrl: coverDraft }),
    });
    setSavingCover(false);
    if (!res.ok) { notify(`Не удалось сохранить обложку\n\n${await reasonOf(res)}`); return; }
    setCoverEdit(null);
    load();
  };

  const handleDelete = async (photo: Photo) => {
    if (!await ask(`Удалить альбом мероприятия «${photo.event.title}»?`)) return;
    const res = await fetch("/api/media", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: photo.id }) });
    if (!res.ok) { notify(`Не удалось удалить альбом\n\n${await reasonOf(res)}`); return; }
    load();
  };

  const toggleBotVisibility = async (photo: Photo) => {
    setToggling(photo.id);
    const res = await fetch("/api/media", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: photo.id, showInBot: !photo.showInBot }),
    });
    if (!res.ok) notify(`Не удалось изменить видимость\n\n${await reasonOf(res)}`);
    await load();
    setToggling(null);
  };

  const visibleCount = photos.filter(p => p.showInBot).length;
  const [q, setQ] = useState("");
  const [inBot, setInBot] = useState<"all" | "shown" | "hidden">("all");
  // Сначала свежие мероприятия — их и ищут чаще всего
  const shown = useMemo(() => photos
    .filter(p => (inBot === "all" || (inBot === "shown") === p.showInBot) && (!q.trim() || matchesQuery(searchText(p), q)))
    .sort((a, b) => b.event.date.localeCompare(a.event.date)), [photos, q, inBot]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <PageIcon />
            <h1 className="page-title">Медиатека</h1>
            <PageHelp
              title="Медиатека"
              description="Фотоальбомы с прошедших мероприятий клуба. Резиденты просматривают их через Telegram-бота."
              sections={[
                { icon: "📸", title: "Добавить альбом", body: "Найдите мероприятие по названию или дате, выберите его и вставьте ссылку на папку с фотографиями — Google Drive, Яндекс.Диск, Telegram-канал. Ссылка должна начинаться с https://" },
                { icon: "🖼️", title: "Обложка", body: "Наведите на карточку и нажмите иконку в правом верхнем углу, чтобы поставить или заменить обложку — картинкой с компьютера или прямой ссылкой. Она показывается и в панели, и в карточке альбома Telegram-бота. Без неё бот отправит обычную текстовую карточку." },
                { icon: "🔍", title: "Поиск", body: "Ищите по названию мероприятия, дате — «октябрь», «12.10» — или по сервису, где лежат фото: «яндекс», «google». Кнопки рядом показывают все альбомы, только видимые в боте или скрытые." },
                { icon: "🤖", title: "Видимость в боте", body: "Переключатель скрывает или показывает альбом в боте, сам альбом при этом остаётся." },
                { icon: "🗑️", title: "Удаление", body: "Иконка корзины на карточке убирает альбом из медиатеки. Сами фотографии по ссылке остаются нетронутыми." },
                { icon: "🔗", title: "Проверьте ссылку", body: "Откройте альбом по кнопке на обложке — резиденты увидят ровно то же самое. Убедитесь, что доступ открыт всем по ссылке." },
              ]}
            />
          </div>
          <p className="text-[#545458] text-[13px] mt-0.5">
            {photos.length} альбомов · {visibleCount} в боте
          </p>
        </div>
        <Button onClick={() => { setEventQuery(""); setShowForm(true); }} className="gap-1.5">
          <Plus className="h-4 w-4" />Добавить альбом
        </Button>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-100 rounded-xl px-4 py-3 text-[12px] text-red-600">
          {error}
        </div>
      )}

      {/*
        Поиск: по названию мероприятия, дате («октябрь», «12.10») и сервису
        ссылки («яндекс»). Рядом — бывшая легенда «в боте / скрыто», теперь
        это ещё и фильтр
      */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868b]" />
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Мероприятие, дата или «яндекс»" className="pl-8 pr-8" aria-label="Поиск по альбомам" />
          {q && (
            <button onClick={() => setQ("")} aria-label="Очистить поиск" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#86868b] hover:text-[#3f3f44]">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="flex rounded-lg border border-black/10 bg-white/80 p-0.5" role="group" aria-label="Видимость в боте">
          {([
            ["all", "Все", null, photos.length],
            ["shown", "В боте", Bot, visibleCount],
            ["hidden", "Скрыто", BotOff, photos.length - visibleCount],
          ] as const).map(([key, label, Icon, n]) => (
            <button key={key} onClick={() => setInBot(key)}
              className={cn("h-8 px-2.5 inline-flex items-center gap-1.5 rounded-md text-[12px] transition-colors", inBot === key ? "bg-[#111] text-white" : "text-[#545458] hover:text-[#111]")}>
              {Icon && <Icon className={cn("h-3.5 w-3.5", inBot !== key && (key === "shown" ? "text-emerald-600" : "text-[#86868b]"))} />}
              {label} <span className={cn("tabular-nums", inBot === key ? "text-white/60" : "text-[#86868b]")}>{n}</span>
            </button>
          ))}
        </div>
        {(q || inBot !== "all") && <span className="text-[12px] text-[#6e6e73]">найдено {shown.length}</span>}
      </div>

      {/* Add form */}
      {showForm && (
        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-heading font-semibold text-[16px] text-[#1d1d1f] tracking-[-0.02em]">
                Добавить фотоотчёт
              </h2>
              <button onClick={() => setShowForm(false)} className="w-7 h-7 flex items-center justify-center rounded-full bg-black/6 hover:bg-black/10 transition-colors">
                <X className="h-3.5 w-3.5 text-[#545458]" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <label htmlFor="photo-event" className="text-[12px] font-medium text-[#545458] mb-1.5 block">Мероприятие *</label>
                <div className="relative mb-2">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868b]" />
                  <Input
                    value={eventQuery}
                    onChange={e => setEventQuery(e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }}
                    placeholder="Найти мероприятие по названию или дате"
                    aria-label="Поиск мероприятий для фотоотчёта"
                    aria-controls="photo-event"
                    aria-describedby="photo-event-search-status"
                    className="pl-8 pr-8"
                  />
                  {eventQuery && (
                    <button type="button" onClick={() => setEventQuery("")} aria-label="Очистить поиск мероприятий" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#86868b] hover:text-[#3f3f44]">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <select
                  id="photo-event"
                  value={form.eventId}
                  onChange={(e) => setForm({ ...form, eventId: e.target.value })}
                  required
                  className="flex h-10 w-full rounded-[12px] border border-black/10 bg-white/80 px-3 text-[14px] text-[#1d1d1f] focus:outline-none focus:ring-2 focus:ring-black/15"
                >
                  <option value="">Выберите мероприятие...</option>
                  {eventOptions.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.title} ({formatDate(ev.date)}){ev.isActive === false ? " — в архиве" : ""}
                    </option>
                  ))}
                </select>
                <p id="photo-event-search-status" role="status" className="text-[11px] text-[#6e6e73] mt-1.5">
                  {eventQuery.trim()
                    ? matchingEvents.length > 0
                      ? `Найдено мероприятий: ${matchingEvents.length}`
                      : "Ничего не найдено. Попробуйте другое название или дату."
                    : "Можно искать по названию или дате, например «октябрь» или «12.10»."}
                </p>
              </div>
              <div>
                <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Ссылка на альбом *</label>
                <Input
                  type="url"
                  value={form.albumUrl}
                  onChange={(e) => setForm({ ...form, albumUrl: e.target.value })}
                  placeholder="https://drive.google.com/..."
                  required
                />
                <p className="text-[11px] text-[#86868b] mt-1">
                  Нужен полный адрес с http:// или https:// — в боте он станет кнопкой «Открыть альбом».
                  Telegram file ID не подойдёт.
                </p>
              </div>
              <div>
                <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Обложка</label>
                <ImageField
                  value={form.coverUrl}
                  onChange={(url) => setForm({ ...form, coverUrl: url })}
                  onError={(m) => notify(m)}
                  hint="Обложка карточки в панели и Telegram-боте. JPG, PNG, WEBP или GIF, до 8 МБ. Необязательно."
                />
              </div>
              <div className="flex gap-2 justify-end pt-1">
                <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Отмена</Button>
                <Button type="submit">Сохранить</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <div className="w-7 h-7 rounded-full border-2 border-[#1d1d1f] border-t-transparent animate-spin" />
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {shown.map((photo) => {
            const isToggling = toggling === photo.id;
            return (
              <Card
                key={photo.id}
                className={`overflow-hidden transition-all duration-200 hover:shadow-[0_4px_32px_rgba(0,0,0,0.10)] ${!photo.showInBot ? "opacity-60" : ""}`}
              >
                {/* Обложка альбома */}
                <div className="h-28 relative group">
                  <AlbumCover url={photo.coverUrl} title={photo.event.title} />

                  {/* Открыть альбом — по всей обложке */}
                  <a
                    href={photo.albumUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Открыть альбом «${photo.event.title}»`}
                    className="absolute inset-0 flex items-center justify-center bg-black/0 group-hover:bg-black/25 transition-colors duration-200"
                  >
                    <ExternalLink className="h-5 w-5 text-white opacity-0 group-hover:opacity-100 transition-opacity drop-shadow" />
                  </a>

                  {/* Обложка — поверх ссылки, поэтому отдельной кнопкой в углу */}
                  <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    <Tip text={photo.coverUrl ? "Заменить обложку" : "Добавить обложку"} side="bottom">
                      <button
                        type="button"
                        onClick={() => openCoverEdit(photo)}
                        aria-label={photo.coverUrl ? "Заменить обложку" : "Добавить обложку"}
                        className="w-7 h-7 flex items-center justify-center rounded-lg bg-white/90 hover:bg-white shadow-sm transition-colors"
                      >
                        <ImagePlus className="h-3.5 w-3.5 text-[#1d1d1f]" />
                      </button>
                    </Tip>
                  </div>

                  {/* Без обложки подсказываем прямо на плашке, иначе кнопку в углу легко не заметить */}
                  {!photo.coverUrl && (
                    <button
                      type="button"
                      onClick={() => openCoverEdit(photo)}
                      className="absolute bottom-2 left-2 text-[11px] font-medium text-[#545458] bg-white/85 hover:bg-white rounded-md px-1.5 py-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      Добавить обложку
                    </button>
                  )}
                </div>

                <CardContent className="p-3.5">
                  <p className="font-medium text-[13px] text-[#1d1d1f] truncate">{photo.event.title}</p>
                  <p className="text-[11px] text-[#545458] mt-0.5 mb-3">{formatDate(photo.event.date)}</p>

                  {/* Controls */}
                  <div className="flex items-center justify-between gap-2">
                    {/* Bot visibility toggle */}
                    <button
                      onClick={() => toggleBotVisibility(photo)}
                      disabled={isToggling}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-[9px] text-[11px] font-medium transition-all duration-200 flex-1 justify-center ${
                        photo.showInBot
                          ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                          : "bg-black/5 text-[#545458] hover:bg-black/10"
                      } ${isToggling ? "opacity-50" : ""}`}
                    >
                      {isToggling ? (
                        <div className="w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
                      ) : photo.showInBot ? (
                        <Bot className="h-3.5 w-3.5" />
                      ) : (
                        <BotOff className="h-3.5 w-3.5" />
                      )}
                      {photo.showInBot ? "В боте" : "Скрыто"}
                    </button>

                    {/* Delete */}
                    <button
                      onClick={() => handleDelete(photo)}
                      className="w-8 h-8 flex items-center justify-center rounded-[9px] hover:bg-red-50 transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-red-400" />
                    </button>
                  </div>
                </CardContent>
              </Card>
            );
          })}

          {coverEdit && (
            <Modal
              open
              onClose={() => setCoverEdit(null)}
              title={`Обложка альбома «${coverEdit.event.title}»`}
            >
              <div className="space-y-4">
                <ImageField
                  value={coverDraft}
                  onChange={setCoverDraft}
                  onError={(m) => notify(m)}
                  hint="Обложка карточки в панели и Telegram-боте. JPG, PNG, WEBP или GIF, до 8 МБ."
                />
                <div className="flex gap-2 justify-end">
                  <Button variant="outline" onClick={() => setCoverEdit(null)}>Отмена</Button>
                  <Button onClick={saveCover} disabled={savingCover}>
                    {savingCover ? "Сохраняем…" : "Сохранить"}
                  </Button>
                </div>
              </div>
            </Modal>
          )}

          {shown.length === 0 && (
            <div className="sm:col-span-2 lg:col-span-3 flex flex-col items-center py-16 text-[#86868b]">
              <div className="w-14 h-14 rounded-full bg-black/4 flex items-center justify-center mb-3">
                {photos.length ? <Search className="h-6 w-6" /> : <ImageIcon className="h-6 w-6" />}
              </div>
              <p className="text-[14px]">{photos.length ? "Ничего не нашлось" : "Нет фотоотчётов"}</p>
              {photos.length > 0 && (
                <button onClick={() => { setQ(""); setInBot("all"); }} className="mt-2 text-[12px] text-[#636366] hover:text-[#111] underline underline-offset-4">Сбросить поиск</button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

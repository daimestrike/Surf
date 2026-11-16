"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Plus, ChevronRight, ChevronDown, Edit2, Trash2, X, BookOpen, FileText } from "lucide-react";
import { PageHelp } from "@/components/ui/page-help";
import { notify, ask, undoable } from "@/components/ui/feedback";
import { PageIcon } from "@/components/admin/page-icon";

interface Article { id: string; title: string; content: string; fileUrl: string | null; linkUrl: string | null; order: number; categoryId: string; }
interface Category { id: string; name: string; order: number; parentId: string | null; children: Category[]; articles: Article[]; }

export default function KnowledgePage() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [modalType, setModalType] = useState<"category" | "article" | null>(null);
  const [parentCat, setParentCat] = useState<Category | null>(null);
  const [editing, setEditing] = useState<{ type: string; id: string } | null>(null);
  const [form, setForm] = useState({ name: "", title: "", content: "", linkUrl: "", order: "0", categoryId: "" });
  const [selectedArticle, setSelectedArticle] = useState<Article | null>(null);
  const [error, setError] = useState("");

  /** Достаёт текст ошибки из ответа сервера */
  const reasonOf = async (res: Response): Promise<string> => {
    try {
      const data = await res.json();
      if (data?.error) return data.error;
    } catch { /* тело не JSON */ }
    return `HTTP ${res.status}`;
  };

  const load = async () => {
    const r = await fetch("/api/knowledge");
    if (!r.ok) {
      setError(`Не удалось загрузить базу знаний: ${await reasonOf(r)}`);
      setLoading(false);
      return;
    }
    setError("");
    const data: Category[] = await r.json();
    setCategories(data);
    // ?article=<id> из поиска — сразу открыть статью
    const wanted = new URLSearchParams(window.location.search).get("article");
    if (wanted) {
      const find = (list: Category[]): Article | undefined => {
        for (const c of list) {
          const hit = (c.articles ?? []).find(x => x.id === wanted) ?? find(c.children ?? []);
          if (hit) return hit;
        }
      };
      const art = find(data);
      if (art) setSelectedArticle(art);
      window.history.replaceState(null, "", window.location.pathname);
    }
    setLoading(false);
  };

  /** Плоский список разделов с путём — для выбора, куда положить статью */
  const flatCategories = (nodes: Category[], prefix = ""): Array<{ id: string; label: string }> =>
    nodes.flatMap(c => [
      { id: c.id, label: prefix + c.name },
      ...flatCategories(c.children ?? [], `${prefix}${c.name} / `),
    ]);

  useEffect(() => { load(); }, []);

  const toggle = (id: string) => setExpanded((prev) => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  const openAddCategory = (parent?: Category) => {
    setParentCat(parent || null); setEditing(null);
    setForm({ name: "", title: "", content: "", linkUrl: "", order: "0", categoryId: "" }); setModalType("category");
  };
  const openAddArticle = (cat: Category) => {
    setParentCat(cat); setEditing(null);
    setForm({ name: "", title: "", content: "", linkUrl: "", order: "0", categoryId: cat.id }); setModalType("article");
  };
  const openEditCategory = (cat: Category) => {
    setParentCat(null); setEditing({ type: "category", id: cat.id });
    setForm({ name: cat.name, title: "", content: "", linkUrl: "", order: String(cat.order), categoryId: "" }); setModalType("category");
  };
  const openEditArticle = (art: Article, cat: Category) => {
    setParentCat(cat); setEditing({ type: "article", id: art.id });
    setForm({ name: "", title: art.title, content: art.content, linkUrl: art.linkUrl || "", order: String(art.order), categoryId: art.categoryId }); setModalType("article");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const method = editing ? "PATCH" : "POST";
    const url = editing ? `/api/knowledge/${editing.id}` : "/api/knowledge";

    const payload = modalType === "category"
      ? { type: "category", name: form.name, parentId: parentCat?.id, order: form.order }
      : { type: "article", categoryId: form.categoryId, title: form.title, content: form.content, linkUrl: form.linkUrl, order: form.order };

    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    // При ошибке форму не закрываем — иначе набранный текст пропадёт
    if (!res.ok) { notify(`Не удалось сохранить\n\n${await reasonOf(res)}`); return; }

    setModalType(null); load();
  };

  const deleteCategory = (id: string, force: boolean) =>
    fetch(`/api/knowledge/${id}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "category", force }),
    });

  const handleDeleteCat = async (cat: Category) => {
    if (!await ask(`Удалить раздел «${cat.name}»?`)) return;

    let res = await deleteCategory(cat.id, false);

    // В разделе есть содержимое — показываем, что именно будет стёрто
    if (res.status === 409) {
      const data = await res.json().catch(() => null);
      const c = data?.contents;
      const parts = [
        c?.subCategories ? `подразделов: ${c.subCategories}` : "",
        c?.articles ? `статей: ${c.articles}` : "",
      ].filter(Boolean).join(", ");

      if (!await ask(
        `В разделе «${cat.name}» есть содержимое (${parts}).\n\n` +
        `Удалить раздел вместе со всем содержимым? Действие необратимо.`
      )) return;

      res = await deleteCategory(cat.id, true);
    }

    if (!res.ok) { notify(`Не удалось удалить раздел\n\n${await reasonOf(res)}`); return; }
    setSelectedArticle(null);
    load();
  };

  const handleDeleteArt = async (id: string) => {
    const strip = (list: Category[]): Category[] => list.map(c => ({ ...c, articles: (c.articles ?? []).filter(a => a.id !== id), children: strip(c.children ?? []) }));
    undoable("Статья удалена", {
      url: `/api/knowledge/${id}`, body: { type: "article" },
      hide: () => { setCategories(strip); if (selectedArticle?.id === id) setSelectedArticle(null); },
      restore: () => { void load(); },
    });
  };

  const renderCategory = (cat: Category, depth = 0): React.ReactNode => {
    const isOpen = expanded.has(cat.id);
    const hasChildren = (cat.children?.length ?? 0) > 0 || (cat.articles?.length ?? 0) > 0;

    return (
      <div key={cat.id} className={depth > 0 ? "ml-4 border-l border-black/6 pl-3" : ""}>
        <div className="flex items-center gap-1.5 py-1.5 group rounded-[10px] px-1 hover:bg-black/[0.03] transition-colors">
          <button onClick={() => toggle(cat.id)} className="flex items-center gap-1.5 flex-1 text-left min-w-0">
            {hasChildren
              ? (isOpen ? <ChevronDown className="h-3.5 w-3.5 text-[#86868b] shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 text-[#86868b] shrink-0" />)
              : <span className="w-3.5 shrink-0" />}
            <BookOpen className="h-3.5 w-3.5 text-[#545458] shrink-0" />
            <span className="font-medium text-[13px] text-[#1d1d1f] truncate">{cat.name}</span>
            <span className="text-[11px] text-[#86868b] shrink-0">
              {(cat.articles?.length ?? 0) + (cat.children?.length ?? 0)}
            </span>
          </button>
          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
            <button onClick={() => openAddCategory(cat)} className="w-6 h-6 flex items-center justify-center rounded-[7px] hover:bg-black/8" title="Подраздел">
              <Plus className="h-3 w-3 text-[#545458]" />
            </button>
            <button onClick={() => openAddArticle(cat)} className="w-6 h-6 flex items-center justify-center rounded-[7px] hover:bg-black/8" title="Статья">
              <FileText className="h-3 w-3 text-[#545458]" />
            </button>
            <button onClick={() => openEditCategory(cat)} className="w-6 h-6 flex items-center justify-center rounded-[7px] hover:bg-black/8">
              <Edit2 className="h-3 w-3 text-[#545458]" />
            </button>
            <button onClick={() => handleDeleteCat(cat)} className="w-6 h-6 flex items-center justify-center rounded-[7px] hover:bg-red-50">
              <Trash2 className="h-3 w-3 text-red-400" />
            </button>
          </div>
        </div>

        {isOpen && (
          <div>
            {(cat.children ?? []).map((child) => renderCategory(child, depth + 1))}
            {(cat.articles ?? []).map((art) => (
              <div
                key={art.id}
                className={`flex items-center gap-1.5 py-1.5 ml-5 px-1 rounded-[10px] cursor-pointer group transition-colors ${selectedArticle?.id === art.id ? "bg-black/6" : "hover:bg-black/[0.03]"}`}
                onClick={() => setSelectedArticle(selectedArticle?.id === art.id ? null : art)}
              >
                <FileText className="h-3.5 w-3.5 text-[#86868b] shrink-0" />
                <span className="text-[13px] text-[#3a3a3c] flex-1 truncate">{art.title}</span>
                <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                  <button onClick={(e) => { e.stopPropagation(); openEditArticle(art, cat); }} className="w-6 h-6 flex items-center justify-center rounded-[7px] hover:bg-black/8">
                    <Edit2 className="h-3 w-3 text-[#545458]" />
                  </button>
                  <button onClick={(e) => { e.stopPropagation(); handleDeleteArt(art.id); }} className="w-6 h-6 flex items-center justify-center rounded-[7px] hover:bg-red-50">
                    <Trash2 className="h-3 w-3 text-red-400" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <PageIcon />
            <h1 className="page-title">База знаний</h1>
            <PageHelp
              title="База знаний"
              description="Информационный центр клуба. Статьи и материалы, доступные резидентам через Telegram-бота."
              sections={[
                { icon: "📁", title: "Категории", body: "Создайте категорию — это раздел базы знаний (например «Правила клуба» или «Партнёры»). Нажмите «+ Категория»." },
                { icon: "📄", title: "Статьи", body: "Внутри раздела создавайте статьи с текстом и ссылкой. Резиденты найдут их в боте по разделам." },
                { icon: "🔗", title: "Ссылка", body: "К статье можно прикрепить внешнюю ссылку — в боте она станет кнопкой под текстом." },
                { icon: "↕️", title: "Порядок", body: "Поле «Порядок» задаёт место в списке: чем меньше число, тем выше пункт в боте." },
              ]}
            />
          </div>
          <p className="text-[#545458] text-[13px] mt-0.5">Управление контентом</p>
        </div>
        <Button onClick={() => openAddCategory()} className="gap-1.5">
          <Plus className="h-4 w-4" />Добавить раздел
        </Button>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-100 rounded-xl px-4 py-3 text-[12px] text-red-600">
          {error}
        </div>
      )}

      {/* Modal form */}
      {modalType && (
        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-heading font-semibold text-[16px] text-[#1d1d1f] tracking-[-0.02em]">
                {modalType === "article"
                  ? (editing ? "Редактировать статью" : `Статья в «${parentCat?.name}»`)
                  : (editing ? "Редактировать раздел" : (parentCat ? `Подраздел в «${parentCat.name}»` : "Новый раздел"))}
              </h2>
              <button onClick={() => setModalType(null)} className="w-7 h-7 flex items-center justify-center rounded-full bg-black/6 hover:bg-black/10 transition-colors">
                <X className="h-3.5 w-3.5 text-[#545458]" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="space-y-3">
              {modalType === "category" ? (
                <div className="grid sm:grid-cols-[1fr_120px] gap-3">
                  <div>
                    <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Название *</label>
                    <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus />
                  </div>
                  <div>
                    <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Порядок</label>
                    <Input type="number" value={form.order} onChange={(e) => setForm({ ...form, order: e.target.value })} />
                  </div>
                </div>
              ) : (
                <>
                  <div className="grid sm:grid-cols-[1fr_120px] gap-3">
                    <div>
                      <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Заголовок *</label>
                      <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required autoFocus />
                    </div>
                    <div>
                      <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Порядок</label>
                      <Input type="number" value={form.order} onChange={(e) => setForm({ ...form, order: e.target.value })} />
                    </div>
                  </div>
                  {/* Раздел выбирается явно — так статью можно перенести в другое место */}
                  <div>
                    <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Раздел *</label>
                    <select
                      value={form.categoryId}
                      onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                      required
                      className="h-9 w-full rounded-xl border border-black/10 bg-white/80 px-3 text-[13px] text-[#1d1d1f] focus:outline-none focus:ring-2 focus:ring-black/12"
                    >
                      <option value="">— выберите раздел —</option>
                      {flatCategories(categories).map(c => (
                        <option key={c.id} value={c.id}>{c.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Содержание *</label>
                    <Textarea value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} rows={6} placeholder="Обычный текст — в боте покажется ровно так, как написано здесь." required />
                    <p className="text-[11px] text-[#86868b] mt-1">
                      Разметка не поддерживается: текст уходит в Telegram как есть, символы * и _ не ломают сообщение.
                    </p>
                  </div>
                  <div>
                    <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Ссылка</label>
                    <Input value={form.linkUrl} onChange={(e) => setForm({ ...form, linkUrl: e.target.value })} placeholder="https://..." />
                  </div>
                </>
              )}
              <div className="flex gap-2 justify-end pt-1">
                <Button type="button" variant="outline" onClick={() => setModalType(null)}>Отмена</Button>
                <Button type="submit">Сохранить</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="grid lg:grid-cols-[340px_1fr] gap-4 items-start">
        <Card>
          <CardContent className="p-3">
            {loading ? (
              <div className="flex justify-center py-8">
                <div className="w-6 h-6 rounded-full border-2 border-[#1d1d1f] border-t-transparent animate-spin" />
              </div>
            ) : categories.length === 0 ? (
              <div className="flex flex-col items-center py-8 text-[#86868b]">
                <BookOpen className="h-8 w-8 mb-2 opacity-40" />
                <p className="text-[13px]">База знаний пуста</p>
              </div>
            ) : (
              <div className="space-y-0.5">
                {categories.map((cat) => renderCategory(cat))}
              </div>
            )}
          </CardContent>
        </Card>

        {selectedArticle ? (
          <Card>
            <CardContent className="p-5">
              <div className="flex items-start justify-between mb-3">
                <h3 className="font-heading font-semibold text-[16px] text-[#1d1d1f] tracking-[-0.02em] flex-1 pr-3">
                  {selectedArticle.title}
                </h3>
                <button onClick={() => setSelectedArticle(null)} className="w-7 h-7 flex items-center justify-center rounded-full bg-black/6 hover:bg-black/10 shrink-0 transition-colors">
                  <X className="h-3.5 w-3.5 text-[#545458]" />
                </button>
              </div>
              <div className="text-[14px] text-[#3a3a3c] leading-relaxed whitespace-pre-wrap">
                {selectedArticle.content}
              </div>
              {selectedArticle.linkUrl && (
                <a href={selectedArticle.linkUrl} target="_blank" rel="noopener noreferrer"
                  className="mt-4 inline-flex items-center gap-1.5 text-[13px] text-[#1d1d1f] font-medium hover:underline">
                  Открыть ссылку →
                </a>
              )}
            </CardContent>
          </Card>
        ) : (
          <div className="hidden lg:flex flex-col items-center justify-center h-48 text-[#86868b]">
            <FileText className="h-10 w-10 mb-2 opacity-30" />
            <p className="text-[13px]">Выберите статью для просмотра</p>
          </div>
        )}
      </div>
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { Bold, Italic, Underline, Strikethrough, Link2, Code, Eraser, X } from "lucide-react";
import { sanitizeTelegramHtml, htmlToPlain } from "@/lib/tg-html";

/**
 * Редактор сообщений для Telegram.
 *
 * Менеджер видит сразу отформатированный текст, а наружу отдаётся HTML только из
 * тех тегов, которые понимает Telegram. Разметку собираем обходом DOM, а не через
 * innerHTML: браузер и вставка из Word оставляют <span style>, <div> и прочий
 * мусор, от которого сообщение в Telegram не отправится.
 */

/** Во что превращаем узел документа при сборке разметки */
function serializeNode(node: Node, out: string[]) {
  if (node.nodeType === Node.TEXT_NODE) {
    out.push(
      (node.textContent ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
    );
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === "br") { out.push("\n"); return; }

  // Браузеры оформляют выделение по-разному: и тегами, и стилями
  const style = el.style;
  const bold = tag === "b" || tag === "strong" || /^(bold|[6-9]00)$/.test(style.fontWeight || "");
  const italic = tag === "i" || tag === "em" || style.fontStyle === "italic";
  const underline = tag === "u" || (style.textDecorationLine || style.textDecoration || "").includes("underline");
  const strike = tag === "s" || tag === "strike" || tag === "del" ||
    (style.textDecorationLine || style.textDecoration || "").includes("line-through");
  const mono = tag === "code" || tag === "pre";
  const link = tag === "a" ? (el.getAttribute("href") || "") : "";

  const wrap: string[] = [];
  if (link) wrap.push(`a href="${link.replace(/"/g, "&quot;")}"`);
  if (bold) wrap.push("b");
  if (italic) wrap.push("i");
  if (underline) wrap.push("u");
  if (strike) wrap.push("s");
  if (mono) wrap.push("code");

  for (const w of wrap) out.push(`<${w}>`);
  el.childNodes.forEach(child => serializeNode(child, out));
  for (const w of [...wrap].reverse()) out.push(`</${w.split(" ")[0]}>`);

  // Блочные элементы разделяют абзацы
  if (["div", "p", "li", "blockquote"].includes(tag)) out.push("\n");
}

function serialize(root: HTMLElement): string {
  const out: string[] = [];
  root.childNodes.forEach(node => serializeNode(node, out));
  // Прогоняем через общий санитайзер — он же чинит перехлёсты и незакрытые теги
  return sanitizeTelegramHtml(out.join(""));
}

/** Панель форматирования: команда выполняется уже по нажатию, не при отрисовке */
const TOOLS = [
  { icon: Bold, title: "Жирный (Ctrl+B)", cmd: "bold" },
  { icon: Italic, title: "Курсив (Ctrl+I)", cmd: "italic" },
  { icon: Underline, title: "Подчёркнутый (Ctrl+U)", cmd: "underline" },
  { icon: Strikethrough, title: "Зачёркнутый", cmd: "strikeThrough" },
  { icon: Code, title: "Моноширинный", cmd: "pre" },
  { icon: Link2, title: "Ссылка", cmd: "link" },
  { icon: Eraser, title: "Убрать форматирование", cmd: "removeFormat" },
];

interface Props {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  rows?: number;
  /** Компактная панель — для поля ответа в диалогах */
  compact?: boolean;
}

export function RichText({ value, onChange, placeholder, rows = 6, compact = false }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("https://");
  const savedRange = useRef<Range | null>(null);

  // Внешнее значение подставляем только когда оно разошлось с содержимым —
  // иначе курсор прыгает на каждый набранный символ
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (serialize(el) !== value) el.innerHTML = sanitizeTelegramHtml(value);
  }, [value]);

  const emit = () => { if (ref.current) onChange(serialize(ref.current)); };

  const exec = (command: string, arg?: string) => {
    ref.current?.focus();
    document.execCommand(command, false, arg);
    emit();
  };

  const openLink = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount) savedRange.current = sel.getRangeAt(0).cloneRange();
    setLinkOpen(true);
  };

  const applyLink = () => {
    const url = linkUrl.trim();
    setLinkOpen(false);
    if (!/^(https?:\/\/|tg:\/\/)/i.test(url)) return;
    ref.current?.focus();
    if (savedRange.current) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(savedRange.current);
    }
    document.execCommand("createLink", false, url);
    emit();
    setLinkUrl("https://");
  };

  const runTool = (cmd: string) => {
    if (cmd === "link") { openLink(); return; }
    if (cmd === "pre") { exec("formatBlock", "pre"); return; }
    exec(cmd);
  };

  const plainLength = htmlToPlain(value).length;
  const empty = plainLength === 0;

  return (
    <div className="space-y-1">
      <div className={`flex items-center gap-0.5 px-1 py-1 bg-black/[0.025] border border-black/10 rounded-t-xl border-b-0 ${compact ? "rounded-xl border-b" : ""}`}>
        {TOOLS.map(({ icon: Icon, title, cmd }) => (
          <button
            key={title}
            type="button"
            title={title}
            // onMouseDown, а не onClick: иначе выделение в редакторе теряется до нажатия
            onMouseDown={e => { e.preventDefault(); runTool(cmd); }}
            className="w-7 h-7 flex items-center justify-center rounded-lg text-[#3f3f44] hover:bg-black/8 hover:text-[#111] transition-colors"
          >
            <Icon className="h-3.5 w-3.5" />
          </button>
        ))}
        {!compact && <span className="ml-auto text-[10px] text-[#86868b] pr-1">{plainLength} симв.</span>}
      </div>

      <div className="relative">
        <div
          ref={ref}
          contentEditable
          suppressContentEditableWarning
          onInput={emit}
          onBlur={emit}
          // Вставляем только текст: из Word и с сайтов приходит разметка,
          // которую Telegram всё равно не примет
          onPaste={e => {
            e.preventDefault();
            const text = e.clipboardData.getData("text/plain");
            document.execCommand("insertText", false, text);
          }}
          onKeyDown={e => {
            if (e.ctrlKey || e.metaKey) {
              if (e.key === "b") { e.preventDefault(); exec("bold"); }
              if (e.key === "i") { e.preventDefault(); exec("italic"); }
              if (e.key === "u") { e.preventDefault(); exec("underline"); }
            }
          }}
          style={{ minHeight: compact ? 44 : rows * 22 }}
          className={`w-full ${compact ? "rounded-xl border" : "rounded-b-xl border"} border-black/10 bg-white/80 px-3 py-2.5 text-[14px] text-[#111] leading-relaxed focus:outline-none focus:ring-2 focus:ring-black/10 overflow-y-auto whitespace-pre-wrap break-words`}
        />
        {empty && placeholder && (
          <p className="absolute left-3 top-2.5 text-[14px] text-[#86868b] pointer-events-none whitespace-pre-wrap">
            {placeholder}
          </p>
        )}
      </div>

      {!compact && (
        <p className="text-[10px] text-[#86868b] pt-0.5">
          Выделите текст и нажмите кнопку · Ctrl+B жирный · Ctrl+I курсив · Ctrl+U подчёркнутый
        </p>
      )}

      {linkOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 backdrop-blur-sm" onClick={() => setLinkOpen(false)}>
          <div className="bg-white rounded-2xl shadow-xl p-5 w-[320px] space-y-3" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <p className="font-semibold text-[14px] text-[#111]">Ссылка</p>
              <button type="button" onClick={() => setLinkOpen(false)} className="w-6 h-6 flex items-center justify-center rounded-full bg-black/5 hover:bg-black/10">
                <X className="h-3.5 w-3.5 text-[#4a4a4f]" />
              </button>
            </div>
            <p className="text-[11px] text-[#636366]">Выделенный текст станет ссылкой</p>
            <input
              autoFocus
              value={linkUrl}
              onChange={e => setLinkUrl(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); applyLink(); } }}
              placeholder="https://..."
              className="w-full rounded-xl border border-black/10 px-3 py-2 text-[13px] font-mono focus:outline-none focus:ring-2 focus:ring-black/10"
            />
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setLinkOpen(false)} className="px-3 py-1.5 rounded-xl text-[12px] text-[#3f3f44] hover:bg-black/5">Отмена</button>
              <button type="button" onClick={applyLink} className="px-3 py-1.5 rounded-xl text-[12px] bg-[#111] text-white hover:bg-[#333]">Вставить</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Показ сообщения с разметкой в панели.
 * Раньше в диалогах теги выводились как текст — менеджер видел «<b>Привет</b>».
 */
export function TgHtml({ html, className }: { html: string; className?: string }) {
  return (
    <span
      className={className}
      dangerouslySetInnerHTML={{ __html: sanitizeTelegramHtml(html).replace(/\n/g, "<br/>") }}
    />
  );
}

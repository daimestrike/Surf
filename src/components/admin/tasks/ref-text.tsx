"use client";

import Link from "next/link";
import { Fragment } from "react";
import { REF_RE } from "@/lib/task-ref-format";

/**
 * Текст задачи или комментария: отсылки @[подпись](/путь) — ссылками-плашками,
 * обычные ссылки http — кликабельными, переносы строк сохраняются
 */
export function RefText({ text, className }: { text: string; className?: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(new RegExp(REF_RE.source, "g"))) {
    const at = m.index ?? 0;
    if (at > last) parts.push(<Plain key={`t${at}`} text={text.slice(last, at)} />);
    parts.push(
      <Link key={`r${at}`} href={m[2]} onClick={e => e.stopPropagation()}
        className="inline-flex items-center rounded-md bg-blue-50 px-1.5 py-px text-[0.95em] font-medium text-blue-700 hover:bg-blue-100 no-underline">
        @{m[1]}
      </Link>,
    );
    last = at + m[0].length;
  }
  if (last < text.length) parts.push(<Plain key="end" text={text.slice(last)} />);
  return <div className={`whitespace-pre-wrap break-words ${className ?? ""}`}>{parts}</div>;
}

function Plain({ text }: { text: string }) {
  const bits = text.split(/(https?:\/\/[^\s<]+)/g);
  return <>{bits.map((b, i) => /^https?:\/\//.test(b)
    ? <a key={i} href={b} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline break-all">{b}</a>
    : <Fragment key={i}>{b}</Fragment>)}</>;
}

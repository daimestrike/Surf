"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Графики для аналитики — простой SVG без библиотек.
 *
 * Правила: одна ось, тонкие столбики со скруглённым верхом, цвет закреплён за
 * серией (а не за рангом), подписи текстовыми токенами, легенда при ≥2 сериях,
 * подсказка по наведению. Палитра — валидированная категориальная:
 * синий, оранжевый, аква, жёлтый.
 */
export const SERIES = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100"] as const;

export interface Point { label: string; value: number }

const fmt = (n: number) => n.toLocaleString("ru-RU");

/** Плитка с одной цифрой */
export function Stat({ label, value, hint, tone, suffix }: { label: string; value: number | string | null; hint?: string; tone?: "good" | "warn" | "bad"; suffix?: string }) {
  return (
    <div className="surface px-4 py-3">
      <p className="text-[10.5px] uppercase tracking-wide text-[#6e6e73] font-medium">{label}</p>
      <p className={cn("font-heading text-[24px] font-semibold tracking-[-0.02em] mt-0.5 leading-none",
        tone === "good" ? "text-emerald-700" : tone === "warn" ? "text-amber-700" : tone === "bad" ? "text-red-600" : "text-[#1d1d1f]")}>
        {value === null || value === undefined ? <span className="text-[#a1a1a6]">—</span> : typeof value === "number" ? fmt(value) : value}
        {suffix && value !== null && <span className="text-[13px] font-normal text-[#6e6e73] ml-1">{suffix}</span>}
      </p>
      {hint && <p className="text-[11px] text-[#86868b] mt-1">{hint}</p>}
    </div>
  );
}

/** Столбики по месяцам, одна или несколько серий (рядом, не в стек) */
export function Bars({ series, height = 140, unit = "" }: { series: Array<{ name: string; color?: string; data: Point[] }>; height?: number; unit?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const labels = series[0]?.data.map(p => p.label) ?? [];
  const max = Math.max(1, ...series.flatMap(s => s.data.map(p => p.value)));
  const w = 100 / Math.max(1, labels.length);
  const n = series.length;
  const bw = (w * 0.7) / n;
  const plotH = height;

  return (
    <div className="space-y-2">
      <div className="relative">
        <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
          {[0.25, 0.5, 0.75, 1].map(f => (
            <line key={f} x1="0" x2="100" y1={plotH - plotH * f} y2={plotH - plotH * f} stroke="#000" strokeOpacity="0.06" strokeWidth="0.3" vectorEffect="non-scaling-stroke" />
          ))}
          {labels.map((_, i) => (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={i * w} y="0" width={w} height={height} fill="transparent" />
              {series.map((s, si) => {
                const v = s.data[i]?.value ?? 0;
                const h = (v / max) * plotH;
                const x = i * w + w * 0.15 + si * bw + (si > 0 ? 0.4 : 0);
                return (
                  <rect key={si} x={x} y={plotH - h} width={bw - (n > 1 ? 0.4 : 0)} height={h}
                    fill={s.color ?? SERIES[si]} opacity={hover === null || hover === i ? 1 : 0.45} rx="0.6" />
                );
              })}
            </g>
          ))}
        </svg>
        {/* Подписи — в HTML: текст внутри растянутого SVG деформируется */}
        <div className="flex mt-1">
          {labels.map((l, i) => <span key={i} className="flex-1 text-center text-[10px] text-[#6e6e73] truncate">{l}</span>)}
        </div>
        {hover !== null && (
          <div className="absolute top-0 pointer-events-none rounded-lg bg-[#1d1d1f] text-white text-[11px] px-2.5 py-1.5 shadow-lg whitespace-nowrap"
            style={{ left: `${Math.min(80, hover * w)}%` }}>
            <p className="text-white/60">{labels[hover]}</p>
            {series.map((s, si) => <p key={si}><span className="inline-block w-2 h-2 rounded-sm mr-1.5" style={{ background: s.color ?? SERIES[si] }} />{s.name}: {fmt(s.data[hover]?.value ?? 0)}{unit}</p>)}
          </div>
        )}
      </div>
      {series.length > 1 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {series.map((s, si) => <span key={si} className="inline-flex items-center gap-1.5 text-[11px] text-[#545458]"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: s.color ?? SERIES[si] }} />{s.name}</span>)}
        </div>
      )}
    </div>
  );
}

/** Горизонтальный рейтинг: подпись, полоска, значение */
export function HBars({ data, color = SERIES[0], max: maxProp, unit = "", extra }: { data: Point[]; color?: string; max?: number; unit?: string; extra?: (p: Point) => string }) {
  const max = maxProp ?? Math.max(1, ...data.map(p => p.value));
  if (data.length === 0) return <p className="text-[12px] text-[#a1a1a6]">Нет данных</p>;
  return (
    <div className="space-y-1.5">
      {data.map((p, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 items-center text-[12px]">
          <div className="min-w-0">
            <div className="flex justify-between gap-2"><span className="text-[#3a3a3c] truncate">{p.label}</span>{extra && <span className="text-[#86868b] shrink-0">{extra(p)}</span>}</div>
            <div className="h-1.5 rounded-full bg-black/[0.05] mt-1 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${(p.value / max) * 100}%`, background: color }} /></div>
          </div>
          <span className="text-[#1d1d1f] tabular-nums w-10 text-right">{fmt(p.value)}{unit}</span>
        </div>
      ))}
    </div>
  );
}

/** Воронка: ступени сужаются, у каждой — доля от первой и от предыдущей */
export function Funnel({ steps }: { steps: Array<{ label: string; value: number }> }) {
  const first = steps[0]?.value || 1;
  return (
    <div className="space-y-1">
      {steps.map((s, i) => {
        const prev = i > 0 ? steps[i - 1].value : s.value;
        const ofPrev = prev > 0 ? Math.round((s.value / prev) * 100) : 0;
        return (
          <div key={s.label} className="grid grid-cols-[120px_minmax(0,1fr)_88px] gap-3 items-center text-[12px]">
            <span className="text-[#3a3a3c] truncate">{s.label}</span>
            <div className="h-5 rounded-md bg-black/[0.04] overflow-hidden">
              <div className="h-full rounded-md flex items-center pl-2 text-[11px] text-white font-medium" style={{ width: `${Math.max(s.value / first * 100, s.value > 0 ? 6 : 0)}%`, background: SERIES[0], opacity: 1 - i * 0.07 }}>
                {s.value > 0 && s.value}
              </div>
            </div>
            <span className="text-[#6e6e73] tabular-nums text-right">
              {Math.round((s.value / first) * 100)}%{i > 0 && <span className="text-[#a1a1a6]"> · {ofPrev}%</span>}
            </span>
          </div>
        );
      })}
      <p className="text-[10.5px] text-[#86868b] pt-1">Первое число — от всех заявок, второе — от предыдущего шага</p>
    </div>
  );
}

export function Panel({ title, hint, children, right }: { title: string; hint?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="surface p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[13px] font-semibold text-[#1d1d1f]">{title}</h2>
          {hint && <p className="text-[11px] text-[#86868b]">{hint}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

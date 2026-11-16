"use client";

import { useRef, useState } from "react";
import { ImagePlus, X, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { MAX_BROADCAST_IMAGES } from "@/lib/broadcast-images";

/** Картинки из буфера обмена или перетаскивания — остальные файлы не трогаем */
export function imageFiles(list: FileList | null | undefined): File[] {
  return Array.from(list ?? []).filter(f => f.type.startsWith("image/"));
}

/**
 * Загрузка картинок рассылки. Хранилище то же, что у обложек мероприятий:
 * файлы лежат рядом с базой и переживают деплой.
 */
/** append — добавить в конец по актуальному состоянию формы: пока грузится, картинки могли убрать */
export function useBroadcastImages(count: number, append: (urls: string[]) => void) {
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState("");

  async function add(files: File[]) {
    if (files.length === 0) return;
    setError("");
    const room = MAX_BROADCAST_IMAGES - count;
    if (room <= 0) { setError(`Не больше ${MAX_BROADCAST_IMAGES} картинок — таков лимит альбома в Telegram`); return; }
    const batch = files.slice(0, room);
    if (files.length > room) setError(`Добавлены первые ${room}: в альбоме Telegram не больше ${MAX_BROADCAST_IMAGES} картинок`);

    setUploading(n => n + batch.length);
    const uploaded: string[] = [];
    for (const file of batch) {
      try {
        const body = new FormData();
        body.append("file", file);
        const res = await fetch("/api/events/payment-image", { method: "POST", body });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Не удалось загрузить картинку");
        uploaded.push(data.url);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setUploading(n => n - 1);
      }
    }
    if (uploaded.length) append(uploaded);
  }

  return { add, uploading, error };
}

export function BroadcastImages({
  images, onChange, onAdd, uploading, error, disabled, blockedReason,
}: {
  images: string[];
  onChange: (next: string[]) => void;
  onAdd: (files: File[]) => void;
  uploading: number;
  error: string;
  disabled?: boolean;
  /** Почему картинки сейчас нельзя добавить (например, выбран кружок) */
  blockedReason?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const full = images.length >= MAX_BROADCAST_IMAGES;
  const locked = disabled || !!blockedReason;

  const move = (from: number, to: number) => {
    const next = [...images];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    onChange(next);
  };

  return (
    <div>
      <div className="flex items-baseline justify-between mb-1.5">
        <label className="text-[11px] font-medium text-[#636366]">Картинки</label>
        <span className="text-[10.5px] text-[#86868b] tabular-nums">{images.length}/{MAX_BROADCAST_IMAGES}</span>
      </div>

      {blockedReason ? (
        <p className="rounded-xl border border-dashed border-[#d1d1d6] px-3 py-2.5 text-[11.5px] text-[#6e6e73]">{blockedReason}</p>
      ) : (
        <div
          onDragOver={e => { if (!locked && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }}
          onDragLeave={() => setOver(false)}
          onDrop={e => { e.preventDefault(); setOver(false); if (!locked) onAdd(imageFiles(e.dataTransfer.files)); }}
          className={`rounded-xl border border-dashed p-2 transition-colors ${over ? "border-[#111] bg-black/[0.03]" : "border-[#d1d1d6]"}`}
        >
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
            {images.map((url, i) => (
              <div key={url} className="group relative aspect-square rounded-lg overflow-hidden bg-black/5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={url} alt={`Картинка ${i + 1}`} className="h-full w-full object-cover" />
                {i === 0 && images.length > 1 && (
                  <span className="absolute left-1 top-1 rounded-md bg-black/60 px-1.5 py-0.5 text-[9.5px] font-medium text-white">обложка</span>
                )}
                <button
                  type="button" disabled={locked}
                  onClick={() => onChange(images.filter(u => u !== url))}
                  aria-label={`Убрать картинку ${i + 1}`}
                  className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
                {images.length > 1 && (
                  <div className="absolute inset-x-1 bottom-1 flex justify-between opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                    <button type="button" disabled={locked || i === 0} onClick={() => move(i, i - 1)} aria-label="Сдвинуть влево"
                      className="flex h-6 w-6 items-center justify-center rounded-full bg-white/90 text-[#111] shadow disabled:opacity-0">
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" disabled={locked || i === images.length - 1} onClick={() => move(i, i + 1)} aria-label="Сдвинуть вправо"
                      className="flex h-6 w-6 items-center justify-center rounded-full bg-white/90 text-[#111] shadow disabled:opacity-0">
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}
            {Array.from({ length: uploading }).map((_, i) => (
              <div key={`up-${i}`} className="aspect-square rounded-lg bg-black/[0.04] flex items-center justify-center">
                <Loader2 className="h-4 w-4 animate-spin text-[#6e6e73]" />
              </div>
            ))}
            {!full && (
              <button
                type="button" disabled={locked} onClick={() => input.current?.click()}
                className="aspect-square rounded-lg border border-black/10 bg-white/70 flex flex-col items-center justify-center gap-1 text-[#545458] hover:bg-black/[0.03] disabled:opacity-50"
              >
                <ImagePlus className="h-4.5 w-4.5" />
                <span className="text-[10.5px]">Добавить</span>
              </button>
            )}
          </div>
          <input
            ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden
            onChange={e => { onAdd(imageFiles(e.target.files)); e.target.value = ""; }}
          />
          <p className="mt-2 text-[10px] text-[#86868b]">
            Можно перетащить сюда или вставить ⌘V в поле текста. Одна картинка уйдёт с текстом подписью, несколько — альбомом.
          </p>
        </div>
      )}
      {error && <p role="alert" className="mt-1.5 text-[11.5px] text-red-600">{error}</p>}
    </div>
  );
}

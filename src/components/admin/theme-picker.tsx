"use client";

import { useState } from "react";
import { Palette, Check } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { THEMES, THEME_STORAGE_KEY, DEFAULT_THEME_ID, themeById } from "@/lib/themes";
import { cn } from "@/lib/utils";

/** Меняет фон немедленно, тем же способом, что и скрипт в разметке */
function applyTheme(id: string) {
  const theme = themeById(id);
  document.documentElement.dataset.appTheme = theme.id;
  document.documentElement.style.setProperty("--app-bg", `url("${theme.image}")`);
}

function savedThemeId() {
  if (typeof window === "undefined") return DEFAULT_THEME_ID;
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved && THEMES.some(theme => theme.id === saved) ? saved : DEFAULT_THEME_ID;
  } catch {
    return DEFAULT_THEME_ID;
  }
}

export function ThemePicker({ collapsed = false }: { collapsed?: boolean }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState(savedThemeId);

  const choose = (id: string) => {
    setCurrent(id);
    applyTheme(id);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, id);
    } catch {
      // не сохранилось — тема продержится до перезагрузки
    }
  };

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        title={collapsed ? "Оформление" : undefined}
        className={cn(
          "flex items-center rounded-[10px] w-full text-[#636366] hover:bg-black/[0.06] hover:text-[#111] transition-all duration-150",
          collapsed ? "h-9 w-9 justify-center mx-auto" : "h-9 gap-2.5 px-2.5"
        )}
      >
        <Palette className="h-[17px] w-[17px] flex-shrink-0" />
        {!collapsed && <span className="text-[13px] font-medium">Оформление</span>}
      </button>

      {open && (
        <Modal open onClose={() => setOpen(false)} title="Оформление панели" width="lg">
          <div className="space-y-3">
            <p className="text-[12.5px] text-[#545458]">
              Фон панели. Выбор сохраняется в этом браузере — у других администраторов останется свой.
            </p>

            {THEMES.map(theme => {
              const active = theme.id === current;
              return (
                <button
                  key={theme.id}
                  type="button"
                  onClick={() => choose(theme.id)}
                  className={cn(
                    "w-full text-left flex gap-3.5 rounded-2xl border p-3 transition-all",
                    active
                      ? "border-[#1d1d1f] bg-black/[0.03]"
                      : "border-black/[0.08] hover:border-black/20 hover:bg-black/[0.02]"
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={theme.image}
                    alt=""
                    className="w-24 h-24 sm:w-28 sm:h-28 rounded-[12px] object-cover shrink-0 bg-black/[0.04]"
                  />

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-medium text-[14px] text-[#1d1d1f]">{theme.name}</p>
                      {active && (
                        <span className="flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                          <Check className="h-3 w-3" />выбрано
                        </span>
                      )}
                    </div>

                    {theme.artist && (
                      <p className="text-[11.5px] text-[#6e6e73] mt-0.5">
                        {theme.artist}{theme.year ? ` · ${theme.year}` : ""}
                      </p>
                    )}

                    {theme.story && (
                      <p className="text-[12px] leading-relaxed text-[#3a3a3c] mt-1.5 whitespace-pre-line">
                        {theme.story}
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </Modal>
      )}
    </>
  );
}

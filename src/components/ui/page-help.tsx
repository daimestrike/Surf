"use client";

import { useState, useEffect } from "react";
import { X, HelpCircle } from "lucide-react";

interface HelpSection {
  icon: string;
  title: string;
  body: string;
}

interface PageHelpProps {
  title: string;
  description: string;
  sections: HelpSection[];
}

export function PageHelp({ title, description, sections }: PageHelpProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open]);

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="w-7 h-7 rounded-full flex items-center justify-center text-[#6e6e73] hover:text-[#3a3a3c] hover:bg-black/6 transition-colors"
        title="Как работает эта страница"
      >
        <HelpCircle size={16} strokeWidth={1.8} />
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          {/* backdrop */}
          <div
            className="absolute inset-0 bg-black/30 backdrop-blur-[6px]"
            onClick={() => setOpen(false)}
          />

          {/* panel */}
          <div className="help-panel relative z-10 w-full max-w-lg bg-white/95 backdrop-blur-xl rounded-2xl shadow-2xl shadow-black/20 overflow-hidden">

            {/* header */}
            <div className="px-6 pt-6 pb-4 border-b border-black/6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-widest text-[#6e6e73] mb-1">Руководство</p>
                  <h2 className="font-heading font-bold text-[20px] text-[#1d1d1f] tracking-[-0.02em]">{title}</h2>
                  <p className="mt-1.5 text-[13.5px] text-[#545458] leading-relaxed">{description}</p>
                </div>
                <button
                  onClick={() => setOpen(false)}
                  className="shrink-0 mt-0.5 w-8 h-8 rounded-full bg-black/6 hover:bg-black/10 flex items-center justify-center transition-colors"
                >
                  <X size={14} strokeWidth={2.5} className="text-[#3a3a3c]" />
                </button>
              </div>
            </div>

            {/* sections */}
            <div className="px-6 py-4 space-y-3 max-h-[60vh] overflow-y-auto">
              {sections.map((s, i) => (
                <div key={i} className="flex gap-3.5 p-3.5 rounded-xl bg-black/[0.03] hover:bg-black/[0.05] transition-colors">
                  <span className="text-[22px] shrink-0 mt-0.5">{s.icon}</span>
                  <div>
                    <p className="font-semibold text-[13.5px] text-[#1d1d1f] mb-0.5">{s.title}</p>
                    <p className="text-[12.5px] text-[#545458] leading-relaxed">{s.body}</p>
                  </div>
                </div>
              ))}
            </div>

            {/* footer */}
            <div className="px-6 pb-5 pt-2">
              <button
                onClick={() => setOpen(false)}
                className="w-full h-10 rounded-xl bg-[#1d1d1f] hover:bg-[#3a3a3c] text-white text-[13.5px] font-semibold transition-colors"
              >
                Понятно
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

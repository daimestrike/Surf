"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Send } from "lucide-react";
import { Button } from "@/components/ui/button";

type Crm = { id: "amocrm" | "bitrix24"; title: string };
type Link = { provider: string; url: string; createdAt: string };

/**
 * Передача заявки в amoCRM или Битрикс24 — сделкой с контактом. Блок виден,
 * только если хотя бы одна CRM настроена на сервере. Повторная передача не
 * создает вторую сделку, а возвращает ссылку на первую.
 */
export function CrmExport({ leadId }: { leadId: string }) {
  const [crms, setCrms] = useState<Crm[]>([]);
  const [links, setLinks] = useState<Link[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/integrations/crm/links?leadId=${encodeURIComponent(leadId)}`, { cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (!cancelled && data) { setCrms(data.crms); setLinks(data.links); } })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [leadId]);

  if (!crms.length) return null;

  async function send(provider: Crm["id"]) {
    setBusy(provider); setError("");
    try {
      const res = await fetch("/api/integrations/crm/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ leadId, provider }) });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Не удалось передать заявку");
      setLinks(l => [...l.filter(x => x.provider !== provider), { provider, url: data.url, createdAt: data.createdAt }]);
    } catch (e) { setError(e instanceof Error ? e.message : "Не удалось передать заявку"); }
    finally { setBusy(""); }
  }

  return (
    <section className="space-y-2">
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[#636366]">CRM</h3>
      <div className="flex flex-wrap gap-2">
        {crms.map(crm => {
          const link = links.find(l => l.provider === crm.id);
          return link
            ? <a key={crm.id} href={link.url} target="_blank" rel="noopener noreferrer" className="inline-flex h-7 items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 text-[12px] font-medium text-emerald-800 hover:bg-emerald-100">
                <ExternalLink className="h-3 w-3" />Сделка в {crm.title}
              </a>
            : <Button key={crm.id} size="sm" variant="outline" disabled={!!busy} onClick={() => send(crm.id)}>
                <Send className="h-3 w-3" />{busy === crm.id ? "Передаём…" : `Передать в ${crm.title}`}
              </Button>;
        })}
      </div>
      {error && <p role="alert" className="text-[11px] text-red-700">{error}</p>}
    </section>
  );
}

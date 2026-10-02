import type { Invoice } from "@prisma/client";
import { sellerConfig } from "./config";
import { FinanceError } from "./domain";

export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
type PrintableInvoice = Pick<Invoice, "id" | "number" | "issuedAt" | "payerName" | "payerInn" | "payerRequisites" | "description" | "amountMinor" | "dueAt"> &
  Partial<Pick<Invoice, "oneCNumber" | "archived">>;
export function printInvoice(invoice: PrintableInvoice, manualMastermind = false): string {
  const seller = sellerConfig();
  if (!seller.name || !seller.inn || !seller.requisites) throw new FinanceError("Для печати счета заполните реквизиты получателя: FINANCE_SELLER_NAME, FINANCE_SELLER_INN, FINANCE_SELLER_REQUISITES", 503);
  const number = invoice.oneCNumber || invoice.number;
  const date = invoice.issuedAt.toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" });
  const rub = (minor: number) => (minor / 100).toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = escapeHtml;
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Счет ${esc(number)}</title>
  <style>body{font:15px Arial,sans-serif;color:#111;max-width:850px;margin:40px auto;padding:24px;line-height:1.6}h1{font-size:25px}table{width:100%;border-collapse:collapse;margin:24px 0}td,th{border:1px solid #888;padding:10px;text-align:left}.details{white-space:pre-wrap}.total{text-align:right;font-size:18px;font-weight:bold}button{padding:10px 18px;cursor:pointer}@media print{button{display:none}body{margin:0}}</style></head><body>
  <button onclick="window.print()">Печать / сохранить PDF</button>
  <h1>Счет на оплату № ${esc(number)} от ${esc(date)}</h1>
  ${invoice.archived ? '<p><strong>Счет находится в архиве. Перед оплатой уточните актуальность у менеджера.</strong></p>' : ""}
  <p><strong>Получатель:</strong> ${esc(seller.name)}<br>ИНН: ${esc(seller.inn)}</p><p class="details">${esc(seller.requisites)}</p>
  <p><strong>Плательщик:</strong> ${esc(invoice.payerName)}${invoice.payerInn ? `<br>ИНН: ${esc(invoice.payerInn)}` : ""}</p>
  <p class="details">${esc(invoice.payerRequisites)}</p>
  <table><thead><tr><th>Услуга</th><th>Количество</th><th>Сумма, ₽</th></tr></thead><tbody><tr><td>${esc(invoice.description)}</td><td>1</td><td>${esc(rub(invoice.amountMinor))}</td></tr></tbody></table>
  <p class="total">Итого к оплате: ${esc(rub(invoice.amountMinor))} ₽</p>
  ${invoice.dueAt ? `<p>Срок оплаты: ${esc(invoice.dueAt.toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" }))}</p>` : ""}
  <p><strong>Назначение платежа:</strong> Оплата по счету № ${esc(number)} от ${esc(date)}. ${manualMastermind ? "MASTERMIND" : "WBSURF"}:${esc(invoice.id)}. ${esc(invoice.description)}</p>
  <p>Условия оказания услуг и налогообложения — согласно договору${manualMastermind ? "." : " и счету в 1С."}</p>
  </body></html>`;
}

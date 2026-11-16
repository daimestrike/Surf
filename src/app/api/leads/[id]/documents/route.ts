import { APP_LEAD_NO_TELEGRAM, isAppLead } from "@/lib/app-lead";
import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { writeFile, unlink } from "fs/promises";
import { existsSync } from "fs";
import { randomUUID } from "crypto";
import path from "path";
import { prisma } from "@/lib/prisma";
import { ALLOWED_DOCUMENT_TYPES, MAX_DOCUMENT_BYTES, uploadsDir, uploadPath } from "@/lib/uploads";
import { sendDocumentToTelegram } from "@/lib/tg-send";
import { adminNameOf } from "@/lib/admin-name";

type Kind = "contract" | "invoice";
const kindOf = (v: unknown): Kind | null => (v === "contract" || v === "invoice" ? v : null);
const fileField = (k: Kind): "contractFile" | "invoiceFile" => (k === "contract" ? "contractFile" : "invoiceFile");
const sentField = (k: Kind): "contractSentAt" | "invoiceSentAt" => (k === "contract" ? "contractSentAt" : "invoiceSentAt");
const label = (k: Kind) => (k === "contract" ? "Договор" : "Счёт");

/**
 * Договор и счёт по заявке.
 *
 * POST multipart {kind, file} — загрузить файл (заменяет прежний).
 * POST json {kind, action: "send"} — отправить лиду в бота продаж.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const lead = await prisma.lead.findUnique({ where: { id }, include: { tariff: true } });
  if (!lead) return NextResponse.json({ error: "Заявка не найдена" }, { status: 404 });

  const ct = req.headers.get("content-type") ?? "";

  if (ct.includes("multipart/form-data")) {
    const form = await req.formData();
    const kind = kindOf(form.get("kind"));
    const file = form.get("file") as File | null;
    if (!kind) return NextResponse.json({ error: "Не указан тип документа" }, { status: 400 });
    if (!file) return NextResponse.json({ error: "Файл не выбран" }, { status: 400 });
    const ext = ALLOWED_DOCUMENT_TYPES[file.type];
    if (!ext) return NextResponse.json({ error: "Подойдёт PDF, DOC/DOCX, JPG или PNG" }, { status: 400 });
    if (file.size > MAX_DOCUMENT_BYTES) return NextResponse.json({ error: "Файл больше 20 МБ" }, { status: 400 });

    const name = `${kind}-${randomUUID()}.${ext}`;
    await writeFile(path.join(uploadsDir("documents"), name), Buffer.from(await file.arrayBuffer()));
    const prev = lead[fileField(kind)];
    if (prev) { const p = uploadPath(prev, "documents"); if (p) await unlink(p).catch(() => {}); }
    const updated = await prisma.lead.update({ where: { id }, data: { [fileField(kind)]: name, [sentField(kind)]: null } });
    return NextResponse.json(updated, { status: 201 });
  }

  const b = await req.json().catch(() => ({}));
  const kind = kindOf(b.kind);
  if (!kind) return NextResponse.json({ error: "Не указан тип документа" }, { status: 400 });

  if (b.action === "delete") {
    const prev = lead[fileField(kind)];
    if (prev) { const p = uploadPath(prev, "documents"); if (p) await unlink(p).catch(() => {}); }
    return NextResponse.json(await prisma.lead.update({ where: { id }, data: { [fileField(kind)]: null, [sentField(kind)]: null } }));
  }

  if (b.action === "send") {
    const fileName = lead[fileField(kind)];
    const full = fileName ? uploadPath(fileName, "documents") : null;
    if (!full || !existsSync(full)) return NextResponse.json({ error: `${label(kind)} ещё не загружен` }, { status: 400 });

    const caption = kind === "contract"
      ? `📄 <b>Договор</b>${lead.tariff ? ` — тариф «${lead.tariff.title}»` : ""}\n\nПосмотрите, пожалуйста. Вопросы — сюда, в этот чат.`
      : `🧾 <b>Счёт на оплату</b>${lead.tariff ? ` — ${lead.tariff.price.toLocaleString("ru-RU")} ₽, «${lead.tariff.title}»` : ""}\n\nПосле оплаты пришлите чек сюда же.`;
    if (isAppLead(lead.telegramId)) return NextResponse.json({ error: APP_LEAD_NO_TELEGRAM }, { status: 400 });
    const r = await sendDocumentToTelegram(lead.telegramId, { path: full, filename: `${label(kind)}${path.extname(full)}` }, caption, lead.botId);
    if (!r.ok) return NextResponse.json({ error: r.error ?? "Telegram не принял документ" }, { status: 502 });

    const data: Record<string, unknown> = { [sentField(kind)]: new Date() };
    // Счёт ушёл — ждём оплату. Стадию двигаем сами: это и есть смысл отправки
    const moveToPayment = kind === "invoice" && ["contract", "verification", "meeting", "approved"].includes(lead.status);
    if (moveToPayment) { data.status = "awaiting_proof"; data.stageChangedAt = new Date(); }
    const updated = await prisma.lead.update({ where: { id }, data });
    if (moveToPayment) {
      await prisma.stageLog.create({ data: { leadId: id, from: lead.status, to: "awaiting_proof", adminName: await adminNameOf(session), note: "Счёт отправлен" } });
    }
    return NextResponse.json(updated);
  }

  return NextResponse.json({ error: "Неизвестное действие" }, { status: 400 });
}

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { emptyToNull } from "@/lib/user-input";

const FIELDS = ["name", "field", "role", "scale", "competence", "useful"] as const;

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // Сценарий бота продаж — только супер-админу
  const denied = await denyUnlessSuperAdmin("Сценарий бота");
  if (denied) return denied;

  const { id } = await params;
  const existing = await prisma.presalePerson.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Не найдено" }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  // Меняем только то, что действительно прислали: страница правит и по одному полю
  const data: Record<string, unknown> = {};
  for (const f of FIELDS) if (f in body) data[f] = String(body[f] ?? "").trim();
  if ("photoUrl" in body) data.photoUrl = emptyToNull(body.photoUrl);
  if ("isActive" in body) data.isActive = !!body.isActive;
  if ("order" in body) data.order = Number(body.order) || 0;

  if ("name" in data && !String(data.name).trim()) {
    return NextResponse.json({ error: "Имя не может быть пустым" }, { status: 400 });
  }

  const person = await prisma.presalePerson.update({ where: { id }, data });
  return NextResponse.json(person);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // Сценарий бота продаж — только супер-админу
  const denied = await denyUnlessSuperAdmin("Сценарий бота");
  if (denied) return denied;

  const { id } = await params;
  const existing = await prisma.presalePerson.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Не найдено" }, { status: 404 });

  await prisma.presalePerson.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}

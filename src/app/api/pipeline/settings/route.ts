import { denyUnlessSection, getSession, denyUnlessSuperAdmin } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

const select = {
  remindResidentsAboutPayment: true, paymentReminderDays: true, remindGroupMeetings: true, remindEventParticipants: true, membershipDigest: true,
  onboardingDays: true, clubRequisites: true,
} as const;

/** Настройки CRM: напоминания, срок внедрения, реквизиты клуба */
export async function GET() {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const s = await prisma.botSettings.upsert({ where: { id: "singleton" }, create: { id: "singleton" }, update: {}, select });
  return NextResponse.json(s);
}

export async function PATCH(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const denied = await denyUnlessSuperAdmin("Изменение настроек CRM");
  if (denied) return denied;
  const b = await req.json().catch(() => ({}));
  const data: Record<string, unknown> = {};
  if (typeof b.remindResidentsAboutPayment === "boolean") data.remindResidentsAboutPayment = b.remindResidentsAboutPayment;
  if (typeof b.remindGroupMeetings === "boolean") data.remindGroupMeetings = b.remindGroupMeetings;
  if (typeof b.remindEventParticipants === "boolean") data.remindEventParticipants = b.remindEventParticipants;
  if (typeof b.membershipDigest === "boolean") data.membershipDigest = b.membershipDigest;
  if (typeof b.onboardingDays === "number" && b.onboardingDays >= 1 && b.onboardingDays <= 90) data.onboardingDays = Math.round(b.onboardingDays);
  if (typeof b.clubRequisites === "string") data.clubRequisites = b.clubRequisites;
  if (Array.isArray(b.paymentReminderDays)) {
    const days = [...new Set(b.paymentReminderDays.map((n: unknown) => Number(n)).filter((n: number) => Number.isInteger(n) && n >= 0 && n <= 60))].sort((a, c) => (c as number) - (a as number));
    data.paymentReminderDays = JSON.stringify(days);
  }
  const s = await prisma.botSettings.upsert({ where: { id: "singleton" }, create: { id: "singleton", ...data }, update: data, select });
  return NextResponse.json(s);
}

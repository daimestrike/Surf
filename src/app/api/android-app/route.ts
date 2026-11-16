import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { ANDROID_DOWNLOAD, ANDROID_PAGE, currentRelease, formatSize, inviteText } from "@/lib/android-app";
import { publicBase } from "@/lib/mobile/card";

/** Ссылка на приложение для окна «Приложение» в панели — любому сотруднику */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const base = publicBase(req);
  const r = currentRelease();
  const pageUrl = `${base}${ANDROID_PAGE}`;
  return NextResponse.json({
    pageUrl,
    downloadUrl: `${base}${ANDROID_DOWNLOAD}`,
    invite: inviteText(pageUrl),
    release: r ? { versionName: r.versionName, file: r.file, size: formatSize(r.size), publishedAt: r.publishedAt } : null,
  });
}

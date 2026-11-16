import { BarChart3 } from "lucide-react";
import { getSession, canSeeAnalytics } from "@/lib/auth";

/**
 * Раздел «Аналитика» — только супер-админу и тем, кому он открыл доступ.
 * Страница клиентская, поэтому проверка здесь: без неё по прямой ссылке
 * открывался бы пустой каркас, а данные всё равно не отдал бы API.
 */
export default async function AnalyticsLayout({ children }: { children: React.ReactNode }) {
  if (await canSeeAnalytics(await getSession())) return children;

  return (
    <div className="flex flex-col items-center justify-center h-64 text-[#a1a1a6]">
      <BarChart3 className="h-10 w-10 mb-3" />
      <p className="text-[14px] font-medium text-[#6e6e73]">Нет доступа к аналитике</p>
      <p className="text-[12px] mt-1 text-center">Его открывает супер-администратор в разделе «Администраторы»</p>
    </div>
  );
}

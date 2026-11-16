import { ShieldCheck } from "lucide-react";

/** Заглушка закрытого раздела — вместо пустого каркаса по прямой ссылке */
export function NoAccess({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex flex-col items-center justify-center h-64 text-[#a1a1a6]">
      <ShieldCheck className="h-10 w-10 mb-3" />
      <p className="text-[14px] font-medium text-[#6e6e73]">{title}</p>
      <p className="text-[12px] mt-1 text-center">{hint}</p>
    </div>
  );
}

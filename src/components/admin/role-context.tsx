"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { canAccessPath, type SectionKey } from "@/lib/section-access";

const RoleContext = createContext<{ role: string; sections: SectionKey[] }>({ role: "", sections: [] });

export function RoleProvider({ role, sections, children }: { role: string; sections: SectionKey[]; children: React.ReactNode }) {
  const [access, setAccess] = useState({ role, sections });
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const res = await fetch("/api/auth/access", { cache: "no-store" });
        if (res.status === 401) { window.location.replace("/login"); return; }
        if (res.ok) {
          const next = await res.json();
          if (active) setAccess(next);
        }
      } catch { /* Следующий опрос обновит меню при восстановлении связи */ }
    };
    const timer = setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    return () => { active = false; clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, []);
  return <RoleContext.Provider value={access}>{children}</RoleContext.Provider>;
}

export const useIsSuperAdmin = () => useContext(RoleContext).role === "super_admin";
export const useSectionAccess = () => useContext(RoleContext);
export function useCanAccess() {
  const access = useSectionAccess();
  return (path: string) => canAccessPath(path, access.sections, access.role === "super_admin");
}

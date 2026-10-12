"use client";

import { createContext, useContext } from "react";

/**
 * Роль аккаунта для клиентских страниц — чтобы не показывать ссылки в
 * закрытые разделы (счета, тарифы, сценарий бота). Сам доступ проверяют
 * сервер и страница; здесь только чтобы не звать туда, куда не пустят
 */
const RoleContext = createContext<{ role: string }>({ role: "" });

export function RoleProvider({ role, children }: { role: string; children: React.ReactNode }) {
  return <RoleContext.Provider value={{ role }}>{children}</RoleContext.Provider>;
}

export const useIsSuperAdmin = () => useContext(RoleContext).role === "super_admin";

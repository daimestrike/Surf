import { FinancePanel } from "@/components/admin/finance-panel";

export default async function FinancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  return <FinancePanel initialUserId={typeof query.userId === "string" ? query.userId : ""}
    authorizationResult={typeof query.alfa === "string" ? query.alfa : typeof query.bank === "string" ? query.bank : ""} />;
}

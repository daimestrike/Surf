import * as XLSX from "xlsx";

export type ExportValue = string | number | boolean | null;
export interface FinancialSheet {
  title: string;
  columns: string[];
  rows: ExportValue[][];
  amounts: number[];
  note?: string;
}

/** Строки остаются строками, суммы — числами. Итоги рассчитаны и сохранены вместе с формулами. */
export function financialWorkbook(data: FinancialSheet): Uint8Array {
  const rows: ExportValue[][] = [[data.title], [data.note ?? `Записей: ${data.rows.length}`], ["Выгружено по МСК", new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })], [], data.columns, ...data.rows];
  const total: ExportValue[] = Array(data.columns.length).fill(null); total[0] = "Итого";
  for (const col of data.amounts) total[col] = Math.round(data.rows.reduce((sum, row) => sum + (typeof row[col] === "number" ? row[col] as number : 0), 0) * 100) / 100;
  rows.push(total);
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet["!cols"] = data.columns.map((label, col) => ({ wch: Math.min(60, data.rows.reduce((width, row) => Math.max(width, String(row[col] ?? "").length + 2), Math.max(14, label.length + 2))) }));
  sheet["!autofilter"] = { ref: XLSX.utils.encode_range({ r: 4, c: 0 }, { r: Math.max(4, 4 + data.rows.length), c: data.columns.length - 1 }) };
  for (const col of data.amounts) {
    for (let row = 5; row < rows.length; row++) {
      const cell = sheet[XLSX.utils.encode_cell({ r: row, c: col })];
      if (cell) cell.z = '#,##0.00" ₽"';
    }
    const cell = sheet[XLSX.utils.encode_cell({ r: rows.length - 1, c: col })];
    if (data.rows.length) cell.f = `SUM(${XLSX.utils.encode_cell({ r: 5, c: col })}:${XLSX.utils.encode_cell({ r: 4 + data.rows.length, c: col })})`;
  }
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Финансы");
  return new Uint8Array(XLSX.write(workbook, { bookType: "xlsx", type: "array" }));
}

export function downloadFinancialExcel(data: FinancialSheet, filename: string) {
  const blob = new Blob([new Uint8Array(financialWorkbook(data))], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url; link.download = `${filename}.xlsx`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

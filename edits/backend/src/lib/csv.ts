/** Neutralise spreadsheet formula injection: cells that start with = + - @ TAB or CR are prefixed with a quote. */
export function sanitizeCsvCell(value: unknown): string {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(sanitizeCsvCell).join(",")];
  for (const row of rows) lines.push(row.map(sanitizeCsvCell).join(","));
  return "﻿" + lines.join("\r\n") + "\r\n"; // BOM so Excel reads UTF-8 names correctly
}

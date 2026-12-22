// CSV that Excel opens cleanly: UTF-8 with a BOM, CRLF lines, every text cell quoted.
// Text starting with = + - @ (or a tab or return) gets a leading apostrophe so Excel never runs it as a formula.
export function cell(value) {
  if (typeof value === 'number') return String(value);
  let s = String(value ?? '');
  if (/^[\s]*[=+\-@]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}
export const toCsv = (rows) => '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';

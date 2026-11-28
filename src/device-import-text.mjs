import { parseCSV } from './domain.mjs';

// Excel copies cells with tabs; CSV exports use commas. Detect the header only,
// so a tab inside a quoted note cannot change the meaning of a CSV file.
export function parseDevicePaste(text) {
  const input = String(text).replace(/^\uFEFF/, '');
  let quoted = false, tabs = 0;
  for (let i = 0; i < input.length; i++) {
    if (input[i] === '"') {
      if (quoted && input[i + 1] === '"') i++;
      else quoted = !quoted;
    } else if (!quoted) {
      if (input[i] === '\n' || input[i] === '\r') break;
      if (input[i] === '\t') tabs++;
    }
  }
  if (!tabs) return parseCSV(input);
  const rows = [];
  let row = [], cell = '';
  quoted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '"') {
      if (quoted && input[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && (ch === '\t' || ch === '\n')) {
      row.push(cell.replace(/\r$/, '')); cell = '';
      if (ch === '\n') { rows.push(row); row = []; }
    } else cell += ch;
  }
  if (quoted) throw Error('粘贴内容的引号不闭合');
  row.push(cell.replace(/\r$/, ''));
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

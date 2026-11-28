// Minimal in-memory stand-in for the WebOffice spreadsheet object model used by cloud-editor-ops.
const colIndex = letters => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const parse = addr => {
  const [a, b = a] = addr.split(':');
  const cell = s => { const m = s.match(/^([A-Z]+)?(\d+)$/); return { c: m[1] ? colIndex(m[1]) : 0, r: Number(m[2]) - 1, wholeRow: !m[1] }; };
  return { from: cell(a), to: cell(b) };
};

function sheet(name, grid) {
  const ws = { Name: name, grid, formats: {} };
  const range = addr => {
    const { from, to } = parse(addr);
    const read = () => Array.from({ length: to.r - from.r + 1 }, (_, i) => Array.from({ length: to.c - from.c + 1 }, (_, j) => grid[from.r + i]?.[from.c + j] ?? ''));
    return {
      get Value() { const v = read(); return v.length === 1 && v[0].length === 1 ? v[0][0] : v; },
      set Value(v) {
        const rows = Array.isArray(v) ? v : [[v]];
        rows.forEach((row, i) => row.forEach((cell, j) => {
          const r = from.r + i, c = from.c + j;
          while (grid.length <= r) grid.push([]);
          const fmt = ws.formats[c] && r >= ws.formats[c][0] && r <= ws.formats[c][1];
          grid[r][c] = cell === null || cell === undefined ? '' : fmt && typeof cell !== 'string' ? String(cell) : cell;
        }));
      },
      set NumberFormat(f) { if (f === '@') for (let c = from.c; c <= to.c; c++) ws.formats[c] = [from.r, to.r]; },
      EntireRow: { Delete() { grid.splice(from.r, 1); } },
      ClearContents() { for (let r = from.r; r <= to.r; r++) for (let c = from.c; c <= to.c; c++) if (grid[r]) grid[r][c] = ''; },
    };
  };
  ws.Range = range;
  Object.defineProperty(ws, 'UsedRange', { get() {
    let last = grid.length; while (last > 0 && !(grid[last - 1] || []).some(v => v !== '' && v !== null && v !== undefined)) last--;
    const width = Math.max(1, ...grid.slice(0, last).map(r => r.length));
    return { Row: 1, Value: last ? range(`A1:${String.fromCharCode(64 + Math.min(width, 26))}${last}`).Value && Array.from({ length: last }, (_, i) => Array.from({ length: width }, (_, j) => grid[i]?.[j] ?? '')) : '', Rows: { Count: last } };
  } });
  return ws;
}

// `book` is projectToWorkbook output; values are written the way an .xlsx upload would hold them.
export function mockApplication(book) {
  const list = [sheet('00说明', [['说明']]), ...book.sheets.map(s => sheet(s.name, [s.header[0], s.header[1], s.header[2], ...s.rows.map(r => r.map(v => v ?? ''))]))];
  const Sheets = { get Count() { return list.length; }, Item: k => (typeof k === 'number' ? list[k - 1] : list.find(s => s.Name === k)) };
  return { ActiveWorkbook: { Sheets, ReadOnly: false }, sheets: list };
}

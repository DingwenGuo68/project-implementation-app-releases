// Builds the cloud workbook (.xlsx) in the browser and turns a read-back workbook into sheet rows.
// Layout matches cloud-workbook.mjs: row 1 Chinese labels, row 2 field keys, row 3 notes, data from row 4.
import { zipSync, strToU8 } from 'fflate';
import { projectToWorkbook, workbookTables, GUIDE_SHEET, HEADER_ROWS, WORKBOOK_VERSION, APP_VERSION } from './cloud-workbook.mjs';

const xmlText = value => String(value)
  // XML 1.0 forbids most control characters; Excel would refuse the file.
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const columnName = index => {
  let n = index + 1, name = '';
  while (n > 0) { const r = (n - 1) % 26; name = String.fromCharCode(65 + r) + name; n = Math.floor((n - 1) / 26); }
  return name;
};

// Style ids (see styles.xml below): 0 default, 1 label, 2 key, 3 note, 4 auto/added label, 5 text data, 6 guide title.
const S = { label: 1, key: 2, note: 3, soft: 4, text: 5, title: 6 };

function cell(ref, value, style) {
  if (value === null || value === undefined || value === '') return style ? `<c r="${ref}" s="${style}"/>` : '';
  const s = style ? ` s="${style}"` : '';
  if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"${s}><v>${value}</v></c>`;
  if (typeof value === 'boolean') return `<c r="${ref}"${s} t="b"><v>${value ? 1 : 0}</v></c>`;
  const text = String(value);
  const space = /^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : '';
  return `<c r="${ref}"${s} t="inlineStr"><is><t${space}>${xmlText(text)}</t></is></c>`;
}

function sheetXml(rows, { widths = [], freeze = null, rowStyles = [] } = {}) {
  const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  const pane = freeze ? `<sheetViews><sheetView workbookViewId="0"><pane xSplit="${freeze.x}" ySplit="${freeze.y}" topLeftCell="${columnName(freeze.x)}${freeze.y + 1}" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>`
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  const body = rows.map((row, r) => {
    const styleOf = rowStyles[r] || (() => 0);
    const cells = row.map((value, c) => cell(columnName(c) + (r + 1), value, styleOf(c, value))).join('');
    return `<row r="${r + 1}">${cells}</row>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${pane}${cols}<sheetData>${body}</sheetData></worksheet>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="5"><font><sz val="11"/><name val="Microsoft YaHei"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font><font><sz val="9"/><color rgb="FF3F63A8"/><name val="Consolas"/></font><font><sz val="9"/><color rgb="FF6B7689"/><name val="Microsoft YaHei"/></font><font><b/><sz val="14"/><name val="Microsoft YaHei"/></font></fonts>
<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F2A3C"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8ECF4"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF7F8FA"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="3" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf numFmtId="0" fontId="0" fillId="5" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

const GUIDE_LINES = [
  ['表头', '第 1 行中文名称；第 2 行字段键（App 按它定位列，请勿修改）；第 3 行填写说明；数据从第 4 行开始。'],
  ['主键', '每张表按 ID 列识别记录，不要用行号、姓名或 WBS 当主键，也不要重复 ID。'],
  ['extra_json', '每张表最后一列保存未单独成列的字段，请勿手改。'],
  ['长文本', '超过单元格上限的内容拆到 99长文本分片，原单元格写 @chunk:引用。'],
  ['日期', '日期统一为文本 YYYY-MM-DD，手工输入时请保持文本格式。'],
];

// Returns the .xlsx bytes for the project.
export function buildCloudWorkbookXlsx(data, { generatedAt = new Date().toISOString() } = {}) {
  const book = projectToWorkbook(data, { generatedAt });
  const tables = new Map(workbookTables().map(t => [t.sheet, t]));
  const guideRows = [['项目实施 App 云文档数据源'], [],
    ['结构版本', `${WORKBOOK_VERSION}（App ${APP_VERSION}）`], ['项目', data.project?.name || ''], ['生成时间', generatedAt], [],
    ...GUIDE_LINES, [], ['工作表', '数据集合', '记录数'],
    ...book.sheets.map(s => [s.name, tables.get(s.name)?.key || s.kind, s.rows.length])];
  const sheets = [{ name: GUIDE_SHEET, xml: sheetXml(guideRows, { widths: [24, 90, 10], rowStyles: [() => S.title] }) }];
  for (const s of book.sheets) {
    const [labels, keys, notes] = s.header;
    const labelStyle = c => (/自动|新增/.test(notes[c] || '') ? S.soft : S.label);
    const widths = keys.map((k, c) => (s.types?.[c] === 'json' || k === 'text' ? 60 : Math.max(10, Math.min(28, String(labels[c]).length * 2 + 4))));
    const textData = (c, value) => (typeof value === 'string' ? S.text : 0);
    const rowStyles = [labelStyle, () => S.key, () => S.note, ...s.rows.map(() => textData)];
    sheets.push({ name: s.name, xml: sheetXml([labels, keys, notes, ...s.rows], { widths, freeze: { x: keys.length > 1 ? 1 : 0, y: HEADER_ROWS }, rowStyles }) });
  }
  const files = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlText(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8(STYLES),
  };
  sheets.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(s.xml); });
  return zipSync(files, { level: 6 });
}

// Options for read-excel-file: keep spaces exactly as stored.
export const CLOUD_READ_OPTIONS = { trim: false };

// `sheets` is read-excel-file output: [{ sheet: name, data: [[...], ...] }].
// Returns { [name]: { keys, rows } } for workbookToProject.
export function sheetsFromRead(sheets) {
  const out = {};
  for (const { sheet, data } of sheets) {
    if (sheet === GUIDE_SHEET || !Array.isArray(data) || data.length < 2) continue;
    const keys = [...data[1]];
    while (keys.length && (keys.at(-1) === null || keys.at(-1) === undefined || keys.at(-1) === '')) keys.pop();
    const rows = data.slice(HEADER_ROWS).map(r => keys.map((_, i) => (r[i] instanceof Date ? r[i].toISOString().slice(0, 10) : r[i] ?? null)))
      .filter(r => r.some(v => v !== null && v !== ''));
    out[sheet] = { keys, rows };
  }
  return out;
}

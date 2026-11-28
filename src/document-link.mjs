// A shared location is often registered by pasting its address into the name field.
// Such a record gets the address as its link and a readable name, so 「打开」 works.
const isUrl = v => /^https?:\/\/\S+$/i.test(String(v ?? '').trim());

export function documentNameFromLink(link, kind) {
  const url = String(link).trim();
  if (/\/folder\//i.test(url)) return '共享文件夹';
  if (/\/file\//i.test(url)) return '共享文件';
  return kind === '文件夹' ? '共享文件夹' : '共享文件';
}

// Returns true when the row was changed.
export function repairDocumentLink(row) {
  if (!row || row.link || !isUrl(row.name)) return false;
  row.link = String(row.name).trim();
  row.name = documentNameFromLink(row.link, row.kind);
  return true;
}

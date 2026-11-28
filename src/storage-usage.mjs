// 主流浏览器对每个访问源的 localStorage 约为 500 万个 UTF-16 字符（约 5MB）。
// 这里按字符数估算，仅用于提前提示，不代表浏览器的精确配额。
export const STORAGE_QUOTA_CHARS = 5_000_000;
export const STORAGE_WARN_RATIO = 0.8;

export function storageUsage(storage, quota = STORAGE_QUOTA_CHARS) {
  let used = 0;
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      used += key.length + (storage.getItem(key)?.length || 0);
    }
  } catch {
    return { used: 0, quota, ratio: 0 };
  }
  return { used, quota, ratio: used / quota };
}

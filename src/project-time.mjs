import { localBusinessDate, validDate } from "../data-model/engineering/rules.mjs";
import { TODAY } from "./data.mjs";

export const DEFAULT_PROJECT_TIMEZONE = "Europe/Amsterdam";

export function projectTimezone(data) {
  const zone = data.project?.timezone || DEFAULT_PROJECT_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return zone;
  } catch {
    return DEFAULT_PROJECT_TIMEZONE;
  }
}

export function projectBusinessDay(data, now = new Date()) {
  return data.workspace_kind === "demo"
    ? TODAY
    : localBusinessDate(now.toISOString(), projectTimezone(data));
}

const minutePattern = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;
const datePattern = /^\d{4}-\d\d-\d\d$/;
const zonedPattern = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;

function validMinute(value) {
  const instant = Date.parse(`${value}:00Z`);
  return minutePattern.test(value) && Number.isFinite(instant) &&
    new Date(instant).toISOString().slice(0, 16) === value;
}

function validZonedTime(value) {
  return zonedPattern.test(value) && validDate(value.slice(0, 10)) &&
    Number(value.slice(11, 13)) < 24 && Number(value.slice(14, 16)) < 60 &&
    Number.isFinite(Date.parse(value));
}

export function isStoredProjectTime(value) {
  return validDate(value) || validZonedTime(value);
}

function localMinute(value, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const part = (key) => parts.find((item) => item.type === key).value;
  return `${part("year").padStart(4, "0")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

export function projectDateTimeInput(value, data) {
  if (!value) return "";
  if (datePattern.test(value)) return "";
  if (validMinute(value)) return value;
  if (!validZonedTime(value)) return "";
  return localMinute(new Date(value), projectTimezone(data));
}

export function projectDateTimeValue(value, data, previousValue) {
  if (!value) return "";
  if (isStoredProjectTime(value)) return value;
  if (!validMinute(value)) {
    throw Error("请选择有效的日期和时间，精确到分钟");
  }
  // An unchanged minute retains seconds and the
  // original side of an autumn clock change.
  if (previousValue && projectDateTimeInput(previousValue, data) === value) return previousValue;
  const timeZone = projectTimezone(data);
  const wallTime = Date.parse(`${value}:00Z`);
  const offsets = new Set();
  for (const hours of [-48, -24, 0, 24, 48]) {
    const instant = wallTime + hours * 60 * 60 * 1000;
    offsets.add(Date.parse(`${localMinute(new Date(instant), timeZone)}:00Z`) - instant);
  }
  const candidates = [...offsets].map((offset) => wallTime - offset)
    .filter((instant) => localMinute(new Date(instant), timeZone) === value)
    .sort((a, b) => a - b);
  if (!candidates.length) throw Error(`该时间在项目时区 ${timeZone} 不存在，请选择有效时间`);
  // New ambiguous times use the earlier occurrence. Existing explicit offsets
  // are preserved above when the same local minute is submitted.
  return new Date(candidates[0]).toISOString();
}

export function formatProjectDateTime(value, data) {
  if (!value) return "";
  if (datePattern.test(value)) return value;
  return projectDateTimeInput(value, data).replace("T", " ") || String(value);
}

export function projectDateTimeNow(data, now = new Date()) {
  const local = localMinute(now, projectTimezone(data));
  const input = `${projectBusinessDay(data, now)}${local.slice(10)}`;
  const currentMinute = new Date(Math.floor(now.getTime() / 60000) * 60000).toISOString();
  return projectDateTimeValue(input, data, currentMinute);
}

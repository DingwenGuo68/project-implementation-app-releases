// Shared by configuration forms, save validation and work-information status.
// A server/service may be recorded before its network settings are known.
export const NETWORK_REQUIRED_FIELDS = ["ip", "subnet", "gateway"];
export const isNetworkRecord = (r) =>
  ["设备网络", "网络设备"].includes(r?.record_kind);
const text = (v) => String(v ?? "").trim();

export function validIPv4(value) {
  const v = text(value);
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(v) &&
    v.split(".").every((part) => Number(part) <= 255);
}

export function validNetworkAddress(value) {
  const v = text(value);
  if (validIPv4(v)) return true;
  if (!v.includes(":") || /[^\da-fA-F:.]/.test(v)) return false;
  const compressed = v.includes("::");
  if ((v.match(/::/g) || []).length > 1) return false;
  const halves = compressed ? v.split("::") : [v];
  const groups = halves.flatMap((half) => half ? half.split(":") : []);
  if (groups.some((group) => !group)) return false;
  let count = 0;
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    if (group.includes(".")) {
      if (i !== groups.length - 1 || !validIPv4(group) || !v.endsWith(group)) return false;
      count += 2;
    } else {
      if (!/^[\da-fA-F]{1,4}$/.test(group)) return false;
      count++;
    }
  }
  return compressed ? count < 8 : count === 8;
}

export function validSubnet(value, ip = "") {
  const v = text(value);
  if (text(ip).includes(":")) return /^\/?\d{1,3}$/.test(v) && Number(v.replace("/", "")) <= 128;
  if (!validIPv4(v)) return false;
  const bits = v.split(".").map((part) => Number(part).toString(2).padStart(8, "0")).join("");
  return /^1*0*$/.test(bits);
}

export function validateNetworkFields(r) {
  if (isNetworkRecord(r) && NETWORK_REQUIRED_FIELDS.some((key) => !text(r[key])))
    throw Error("网络配置请填写 IP、掩码和网关；网卡名称、MAC、VLAN 与无线信息可按需填写");
  if (text(r.ip) && !validNetworkAddress(r.ip)) throw Error("请填写有效的 IP 地址");
  if (text(r.subnet) && !validSubnet(r.subnet, r.ip))
    throw Error("请填写有效且连续的子网掩码；IPv6 请填写 0–128 的前缀长度");
  if (text(r.gateway) && !validNetworkAddress(r.gateway)) throw Error("请填写有效的网关地址");
  if (text(r.mac) && !/^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(text(r.mac)))
    throw Error("MAC 地址格式应为 00:11:22:33:44:55");
}

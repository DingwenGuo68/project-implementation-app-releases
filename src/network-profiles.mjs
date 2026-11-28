import { validIPv4, validSubnet, isNetworkRecord } from "./network-fields.mjs";

const asText = value => String(value ?? "").trim();
const octets = value => value.split(".").map(Number);
const addressNumber = value => octets(value).reduce((number, octet) => number * 256 + octet, 0);
const normalizedAddress = value => octets(value).join(".");

export const networkProfiles = data => data.network_profiles ?? [];
export const networkProfile = (data, id) => networkProfiles(data).find(profile => profile.id === id);

export function profileIpPrefix(profile) {
  const start = profile.start_ip.split(".");
  const end = profile.end_ip.split(".");
  const firstDifference = start.findIndex((part, index) => part !== end[index]);
  return start.slice(0, firstDifference === -1 ? 3 : firstDifference);
}

export function resolveProfileIp(profile, value) {
  const input = asText(value);
  const prefix = profileIpPrefix(profile);
  const address = validIPv4(input) ? input : [...prefix, input].join(".");
  if (!input || !validIPv4(address)) throw Error("请填写完整的 IPv4 地址或该网段的 IP 尾段");
  const number = addressNumber(address);
  if (number < addressNumber(profile.start_ip) || number > addressNumber(profile.end_ip))
    throw Error(`IP 地址须在 ${profile.start_ip} 至 ${profile.end_ip} 范围内`);
  if (number === addressNumber(profile.gateway)) throw Error("设备 IP 地址不能与网关相同");
  return normalizedAddress(address);
}

export function saveNetworkProfile(data, input) {
  const profile = {
    id: input.id || crypto.randomUUID(),
    name: asText(input.name),
    start_ip: asText(input.start_ip),
    end_ip: asText(input.end_ip),
    subnet: asText(input.subnet),
    gateway: asText(input.gateway),
  };
  if (!profile.name) throw Error("请填写网段名称");
  const profiles = networkProfiles(data);
  if (profiles.some(p => p.id !== profile.id && p.name.toLowerCase() === profile.name.toLowerCase()))
    throw Error("已有同名网段，请使用其他名称");
  if (![profile.start_ip, profile.end_ip, profile.gateway].every(validIPv4))
    throw Error("请填写有效的起始 IP、结束 IP 和网关地址");
  if (!validSubnet(profile.subnet, profile.start_ip)) throw Error("请填写有效且连续的 IPv4 子网掩码");
  for (const key of ["start_ip", "end_ip", "subnet", "gateway"])
    profile[key] = normalizedAddress(profile[key]);
  const start = addressNumber(profile.start_ip);
  const end = addressNumber(profile.end_ip);
  const mask = addressNumber(profile.subnet);
  const gateway = addressNumber(profile.gateway);
  const network = (gateway & mask) >>> 0;
  const broadcast = (network | ~mask) >>> 0;
  if (start > end) throw Error("起始 IP 不能大于结束 IP");
  if (start <= network || end >= broadcast || gateway === network || gateway === broadcast)
    throw Error("IP 范围与网关须位于同一子网的可用主机地址内");
  if (start === end && start === gateway) throw Error("地址范围至少包含一个可用于设备的 IP");
  for (const row of data.systems.filter(r => r.network_profile_id === profile.id)) {
    try {
      resolveProfileIp(profile, row.ip);
    } catch {
      throw Error(`新网段配置与已登记的 ${row.service_name} · ${row.ip} 冲突，请先调整该记录`);
    }
  }
  const updated = profiles.some(p => p.id === profile.id);
  data.network_profiles = updated ? profiles.map(p => p.id === profile.id ? profile : p) : [...profiles, profile];
  return profile;
}

export function effectiveNetworkConfig(data, row) {
  const profile = networkProfile(data, row.network_profile_id);
  return profile ? { ...row, subnet: profile.subnet, gateway: profile.gateway } : row;
}

export function sharesRegisteredSubnet(data, a, b) {
  if (!a.network_profile_id || !b.network_profile_id || a.network_profile_id === b.network_profile_id) return true;
  const left = effectiveNetworkConfig(data, a), right = effectiveNetworkConfig(data, b);
  if (!validIPv4(left.subnet) || !validIPv4(right.subnet) ||
      !validIPv4(left.gateway) || !validIPv4(right.gateway)) return false;
  const mask = addressNumber(left.subnet);
  return mask === addressNumber(right.subnet) &&
    (addressNumber(left.gateway) & mask) === (addressNumber(right.gateway) & mask);
}

export function prepareProfiledNetwork(data, row) {
  if (!row.network_profile_id) return row;
  const profile = networkProfile(data, row.network_profile_id);
  if (!isNetworkRecord(row) || !profile) throw Error("请选择可用网段，或改为独立填写地址");
  const ip = resolveProfileIp(profile, row.ip);
  return { ...row, ip, subnet: "", gateway: "" };
}

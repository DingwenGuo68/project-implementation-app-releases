export const isDeviceNetwork = row => row.record_kind === "设备网络" ||
  (row.record_kind === "网络设备" && !!row.device_id);

export function siteWifi(data) {
  return {
    ssid: data.project.site_wifi_ssid || "",
    credentialReference: data.project.site_wifi_credential_reference || "",
  };
}

export function usesSiteWifi(data, row) {
  if (!isDeviceNetwork(row)) return false;
  if (row.use_site_wifi) return row.use_site_wifi === "是";
  const wifi = siteWifi(data);
  return !!wifi.ssid && (
    (!row.record_id && !row.ssid && !row.credential_reference) ||
    (row.ssid === wifi.ssid && (!row.credential_reference || row.credential_reference === wifi.credentialReference))
  );
}

export function deviceWifi(data, row) {
  return usesSiteWifi(data, row) ? siteWifi(data) : {
    ssid: row.ssid || "",
    credentialReference: row.credential_reference || "",
  };
}

export function saveSiteWifi(data, { ssid, credentialReference }) {
  const name = ssid.trim();
  if (!name) throw Error("请填写现场 Wi-Fi 的 SSID");
  // Persist recognised existing users before changing SSID or credential reference.
  const existing = new Set(data.systems.filter(row => usesSiteWifi(data, row)));
  data.project.site_wifi_ssid = name;
  data.project.site_wifi_credential_reference = credentialReference.trim();
  for (const row of data.systems) {
    if (existing.has(row) || usesSiteWifi(data, row)) row.use_site_wifi = "是";
  }
}

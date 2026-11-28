import test from "node:test";
import assert from "node:assert/strict";
import { blankProject } from "../src/project-config.mjs";
import { deviceWifi, saveSiteWifi, usesSiteWifi } from "../src/site-wifi.mjs";
import { saveConfig } from "../src/linked-work.mjs";

test("site Wi-Fi is shared with matching legacy records and new device networks", () => {
  const d = blankProject();
  const base = { record_kind: "设备网络", service_name: "机器人", ip: "192.0.2.1", subnet: "255.255.255.0", gateway: "192.0.2.254" };
  const first = { ...base, record_id: "one", ssid: "SITE-TEST", credential_reference: "验收凭据条目" };
  const alternate = { ...base, record_id: "two", ssid: "SITE-TEST", credential_reference: "另一独立凭据" };
  d.systems.push(first, alternate);
  saveSiteWifi(d, { ssid: "SITE-TEST", credentialReference: "验收凭据条目" });
  assert.ok(usesSiteWifi(d, first));
  assert.ok(!usesSiteWifi(d, alternate));
  assert.ok(usesSiteWifi(d, { ...base, ip: "192.0.2.2" }));
  const second = saveConfig(d, { ...base, ip: "192.0.2.2", use_site_wifi: "是" });
  assert.equal(second.ssid, undefined);
  assert.equal(second.credential_reference, undefined);

  saveSiteWifi(d, { ssid: "SITE-RENAMED", credentialReference: "换版凭据条目" });
  assert.deepEqual(deviceWifi(d, first), deviceWifi(d, second));
  assert.equal(deviceWifi(d, second).ssid, "SITE-RENAMED");
  assert.equal(deviceWifi(d, alternate).credentialReference, "另一独立凭据");
  assert.equal(first.ip, "192.0.2.1");
  assert.equal(second.ip, "192.0.2.2");
});

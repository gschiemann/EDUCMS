/**
 * The media hosts native video trusts: the storage project in use today and
 * our own name for the storage service. Exact names only. The three readers
 * that carry a media URL (protocol 1, 2 and 3) and the APK must agree.
 */
import fs from "fs";
import path from "path";
import { isNativeMediaHost, NATIVE_MEDIA_HOSTS } from "../nativeMediaHosts";
import {
  readNativeSharedVideoDescriptor,
  readNativeVideoDescriptor,
} from "../nativeSharedVideo";
import { readNativeVideoItems } from "../nativeZones";

const screen = "40864836-9367-47a3-b349-ba1c3378f814";
const peer = "80bf9b8d-1271-4b21-bb5b-0626ce6a8092";
const tenant = "28d09f9d-0a6c-4828-b46d-38712eb69f1f";
const assetId = "9c0eb1c6-2486-484a-863d-e74c2dde5e93";
const asset = (url: string) => ({
  id: assetId,
  url,
  sha256: "d".repeat(64),
  size: 10_000_000,
  width: 1920,
  height: 1080,
  fps: 30,
});
const v1 = (url: string) => ({
  version: 1,
  screenId: screen,
  tenantId: tenant,
  primaryScreenId: screen,
  peerScreenId: peer,
  faceIndex: 0,
  revision: "rev",
  asset: asset(url),
  transform: { orientation: "LANDSCAPE", rotation: 0, fit: "fill" },
});
const v2 = (url: string) => ({
  version: 2,
  screenId: screen,
  tenantId: tenant,
  faceIndex: 0,
  revision: "rev2",
  asset: asset(url),
  transform: { orientation: "LANDSCAPE", fit: "cover" },
});
const v3 = (url: string) => ({
  version: 3,
  screenId: screen,
  tenantId: tenant,
  faceIndex: 0,
  revision: "rev3",
  orientation: "LANDSCAPE",
  items: [{ slot: "item:v1", loop: false, asset: asset(url) }],
});
const readers: Array<[string, (url: string) => unknown]> = [
  ["protocol 1", (url) => readNativeSharedVideoDescriptor(v1(url))],
  ["protocol 2", (url) => readNativeVideoDescriptor(v2(url))],
  ["protocol 3", (url) => readNativeVideoItems(v3(url))],
];

const PATH = "/storage/v1/object/public/assets/tenant/file.mp4";
const ACCEPTED = [
  `https://bhdaxzfalaycfopvcopm.supabase.co${PATH}`,
  `https://storage.venue-os.app${PATH}`,
  `https://storage.venue-os.app:443${PATH}`,
  "https://storage.venue-os.app/storage/v1/object/sign/assets/tenant/file.mp4?token=abc",
];
const REFUSED = [
  `http://storage.venue-os.app${PATH}`,
  `https://storage.venue-os.app:8443${PATH}`,
  `https://user:pass@storage.venue-os.app${PATH}`,
  `https://storage.venue-os.app${PATH}#frag`,
  "https://storage.venue-os.app/storage/v1/object/public/other/x.mp4",
  "https://storage.venue-os.app/storage/v1/object/public/assets/%2e%2e/x.mp4",
  // Exact names only: the apex, a sibling, a deeper name and look-alikes.
  `https://venue-os.app${PATH}`,
  `https://api.venue-os.app${PATH}`,
  `https://evil.storage.venue-os.app${PATH}`,
  `https://xstorage.venue-os.app${PATH}`,
  `https://storage.venue-os.app.evil.com${PATH}`,
  `https://storage.venue-os.app@evil.com${PATH}`,
  `https://bhdaxzfalaycfopvcopm.supabase.co.evil.com${PATH}`,
  `https://other.supabase.co${PATH}`,
];

describe("native media hosts", () => {
  it("is exactly the two names, matched whole", () => {
    expect([...NATIVE_MEDIA_HOSTS]).toEqual([
      "bhdaxzfalaycfopvcopm.supabase.co",
      "storage.venue-os.app",
    ]);
    expect(isNativeMediaHost("storage.venue-os.app")).toBe(true);
    for (const host of ["", "venue-os.app", "a.storage.venue-os.app", "storage.venue-os.app.", "supabase.co"])
      expect(isNativeMediaHost(host)).toBe(false);
  });

  it.each(readers)("%s accepts a file on either name and nothing else", (_name, read) => {
    for (const url of ACCEPTED) expect([url, read(url) !== null]).toEqual([url, true]);
    for (const url of REFUSED) expect([url, read(url)]).toEqual([url, null]);
  });

  it("the APK trusts the same names (reads the Kotlin, fails on drift)", () => {
    const kt = fs.readFileSync(
      path.resolve(
        __dirname,
        "../../../../../player/app/src/main/java/com/educms/player/media/SharedVideoPolicy.kt",
      ),
      "utf8",
    );
    const line = /val MEDIA_HOSTS: Set<String> = setOf\(([^)]*)\)/.exec(kt);
    expect(line).not.toBeNull();
    const hosts = line![1].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
    expect(hosts).toEqual([...NATIVE_MEDIA_HOSTS]);
    // The host test must go through the list, not a literal beside it.
    expect(kt).toMatch(/u\.host in MEDIA_HOSTS/);
    expect(kt).not.toMatch(/u\.host == "/);
  });
});

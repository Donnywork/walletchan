import { getAddress, isAddress, type Address, type Hex } from "viem";
import { LOCAL_VAULT_MAX_ENVELOPE_BYTES, LOCAL_VAULT_ENVELOPE_VERSION } from "./envelope";

export const MAX_SCAN_ANNOUNCEMENTS = 150;

export type ScanAnnouncement = {
  stealthAddress: Address;
  ephemeralPubKey: Hex;
  viewTag: number;
};
export type ScanMatch = { account: Address; stealthAddress: Address };

function exactObject(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
  );
}

export function buildScanEnvelope(id: string, rows: readonly ScanAnnouncement[]): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || rows.length > MAX_SCAN_ANNOUNCEMENTS) {
    throw new Error("Invalid stealthScan ID or batch size");
  }
  const seen = new Set<string>();
  const announcements = rows.map(({ stealthAddress, ephemeralPubKey, viewTag }) => {
    if (
      !isAddress(stealthAddress) ||
      !/^0x0[23][0-9a-fA-F]{64}$/.test(ephemeralPubKey) ||
      !Number.isInteger(viewTag) ||
      viewTag < 0 ||
      viewTag > 255
    )
      throw new Error("Invalid scan announcement");
    const key = stealthAddress.toLowerCase();
    if (seen.has(key)) throw new Error("A scan envelope must contain distinct stealth addresses");
    seen.add(key);
    return { stealthAddress, ephemeralPubKey, viewTag };
  });
  const text = JSON.stringify({
    v: LOCAL_VAULT_ENVELOPE_VERSION,
    id,
    method: "stealthScan",
    params: { chainId: 11155111, announcements },
  });
  if (new TextEncoder().encode(text).length > LOCAL_VAULT_MAX_ENVELOPE_BYTES)
    throw new Error("Scan envelope exceeds 32 KiB");
  return text;
}

export function parseScanMatches(
  text: string,
  id: string,
  announcements: readonly ScanAnnouncement[],
  allowedOwners: readonly Address[],
): ScanMatch[] {
  if (
    typeof text !== "string" ||
    text.length > LOCAL_VAULT_MAX_ENVELOPE_BYTES ||
    new TextEncoder().encode(text).length > LOCAL_VAULT_MAX_ENVELOPE_BYTES
  )
    throw new Error("Scan response exceeds 32 KiB");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Paste the complete scan response JSON");
  }
  if (
    !exactObject(parsed, ["v", "id", "result"]) ||
    parsed.v !== 1 ||
    parsed.id !== id ||
    !exactObject(parsed.result, ["matches"]) ||
    !Array.isArray(parsed.result.matches) ||
    parsed.result.matches.length > announcements.length
  )
    throw new Error("Scan response does not match the pending request");

  // The accepted JSON shape consists of four outer keys and two keys per match.
  // Count member names in the original JSON: JSON.parse alone loses repeated keys.
  let count = 0;
  for (const token of text.matchAll(/"(?:\\.|[^"\\])*"\s*(:)?/g)) {
    if (token[1]) count++;
  }
  if (count !== 4 + 2 * parsed.result.matches.length)
    throw new Error("Duplicate or unexpected scan response fields");
  const remaining = new Set(announcements.map((item) => item.stealthAddress.toLowerCase()));
  const owners = new Set(allowedOwners.map((a) => a.toLowerCase()));
  return parsed.result.matches.map((item: unknown) => {
    if (
      !exactObject(item, ["account", "stealthAddress"]) ||
      typeof item.account !== "string" ||
      typeof item.stealthAddress !== "string" ||
      !isAddress(item.account) ||
      !isAddress(item.stealthAddress)
    ) {
      throw new Error("Invalid LocalVault scan match");
    }
    if (!owners.has(item.account.toLowerCase()))
      throw new Error("Scan match belongs to an unknown LocalVault account");
    if (!remaining.delete(item.stealthAddress.toLowerCase()))
      throw new Error("Unrequested or repeated stealth address in response");
    return { account: getAddress(item.account), stealthAddress: getAddress(item.stealthAddress) };
  });
}

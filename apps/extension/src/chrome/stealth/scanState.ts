import { Point } from "@noble/secp256k1";
import { getAddress, isAddress, type Address, type Hex } from "viem";
import {
  buildScanEnvelope,
  MAX_SCAN_ANNOUNCEMENTS,
  type ScanAnnouncement,
} from "../localVault/stealthScan";
import { ANNOUNCER_START_BLOCK, PINNED_TOKEN } from "./deployment";

export interface ScanCursor {
  nextBlock: number;
  afterLogIndex: number;
  endBlock: number;
  endHash: Hex;
}

export interface ScanRow extends ScanAnnouncement {
  metadata: Hex;
  // Pending scans store just the view tag and digest for oversized onchain metadata.
  metadataHash?: Hex;
  blockNumber: number;
  logIndex: number;
  transactionHash: Hex;
}

export interface PendingScan {
  id: string;
  envelope: string;
  throughBlock: number;
  rows: ScanRow[];
  startCursor: ScanCursor;
  nextCursor: ScanCursor | null;
  endBlock: number;
  endHash: Hex;
}

export function publicScanBatch({ id, envelope, throughBlock }: PendingScan) {
  return { id, envelope, throughBlock };
}

export interface FundedMatch extends ScanRow {
  account: Address;
  additionalAnnouncements?: ScanRow[];
  balances: { asset: "eth" | Address; amount: string }[];
}

export const INLINE_METADATA_BYTES = 2_048;
export const hashPattern = /^0x[0-9a-f]{64}$/i;
export const hexBytes = /^0x(?:[0-9a-fA-F]{2})+$/;
export const validInt = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v);
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function compressedKey(key: unknown): key is Hex {
  if (typeof key !== "string" || !/^0x0[23][a-fA-F0-9]{64}$/.test(key)) return false;
  try {
    Point.fromHex(key.slice(2));
    return true;
  } catch {
    return false;
  }
}

export function assertScanCursor(value: unknown): asserts value is ScanCursor {
  if (
    !object(value) ||
    !validInt(value.nextBlock) ||
    value.nextBlock < ANNOUNCER_START_BLOCK ||
    !validInt(value.endBlock) ||
    value.endBlock < value.nextBlock ||
    !validInt(value.afterLogIndex) ||
    value.afterLogIndex < -1 ||
    typeof value.endHash !== "string" ||
    !hashPattern.test(value.endHash)
  ) {
    throw new Error("Invalid saved scan cursor");
  }
}
function assertRow(value: unknown): asserts value is ScanRow {
  if (
    !object(value) ||
    typeof value.stealthAddress !== "string" ||
    !isAddress(value.stealthAddress) ||
    !compressedKey(value.ephemeralPubKey) ||
    typeof value.metadata !== "string" ||
    !hexBytes.test(value.metadata) ||
    ("metadataHash" in value &&
      (typeof value.metadataHash !== "string" ||
        !hashPattern.test(value.metadataHash) ||
        value.metadata.length !== 4)) ||
    !validInt(value.viewTag) ||
    value.viewTag !== Number.parseInt(value.metadata.slice(2, 4), 16) ||
    !validInt(value.blockNumber) ||
    value.blockNumber < ANNOUNCER_START_BLOCK ||
    !validInt(value.logIndex) ||
    value.logIndex < 0 ||
    typeof value.transactionHash !== "string" ||
    !hashPattern.test(value.transactionHash)
  )
    throw new Error("Invalid saved announcement");
}
export function assertFundedMatch(value: unknown): asserts value is FundedMatch {
  assertRow(value);
  if (
    !("account" in value) ||
    typeof value.account !== "string" ||
    !isAddress(value.account) ||
    !("balances" in value) ||
    !Array.isArray(value.balances)
  )
    throw new Error("Invalid saved match");
  const hints = new Set(["eth", PINNED_TOKEN.address.toLowerCase()]);
  const seenEvents = new Set<string>();
  const extra = "additionalAnnouncements" in value ? value.additionalAnnouncements : [];
  if (!Array.isArray(extra)) throw new Error("Invalid saved announcements");
  for (const row of [value, ...extra]) {
    assertRow(row);
    const eventId = row.transactionHash.toLowerCase() + ":" + row.logIndex;
    if (
      row.metadataHash ||
      row.stealthAddress.toLowerCase() !== value.stealthAddress.toLowerCase() ||
      seenEvents.has(eventId)
    )
      throw new Error("Invalid saved announcements for stealth address");
    seenEvents.add(eventId);
    const hinted = tokenHint(row.metadata);
    if (hinted) hints.add(hinted.toLowerCase());
  }
  const seen = new Set<string>();
  for (const balance of value.balances) {
    if (
      !object(balance) ||
      typeof balance.asset !== "string" ||
      (balance.asset !== "eth" && !isAddress(balance.asset)) ||
      !hints.has(balance.asset.toLowerCase()) ||
      typeof balance.amount !== "string" ||
      !/^[1-9][0-9]{0,77}$/.test(balance.amount) ||
      BigInt(balance.amount) >= 1n << 256n ||
      seen.has(balance.asset.toLowerCase())
    )
      throw new Error("Invalid saved stealth balance");
    seen.add(balance.asset.toLowerCase());
  }
}

export function after(pos: { blockNumber: number; logIndex: number }, cursor: ScanCursor) {
  return (
    pos.blockNumber > cursor.nextBlock ||
    (pos.blockNumber === cursor.nextBlock && pos.logIndex > cursor.afterLogIndex)
  );
}

export function assertPendingScan(value: unknown): asserts value is PendingScan {
  if (
    !object(value) ||
    typeof value.id !== "string" ||
    typeof value.envelope !== "string" ||
    !Array.isArray(value.rows) ||
    value.rows.length > MAX_SCAN_ANNOUNCEMENTS
  )
    throw new Error("Invalid pending stealth scan");
  assertScanCursor(value.startCursor);
  const start = value.startCursor;
  if (value.endBlock !== start.endBlock || value.endHash !== start.endHash)
    throw new Error("Inconsistent scan snapshot");
  if (value.nextCursor !== null) {
    assertScanCursor(value.nextCursor);
    const next = value.nextCursor;
    if (
      next.endBlock !== start.endBlock ||
      next.endHash !== start.endHash ||
      next.nextBlock < start.nextBlock ||
      (next.nextBlock === start.nextBlock && next.afterLogIndex <= start.afterLogIndex) ||
      value.throughBlock !== next.nextBlock - 1
    ) {
      throw new Error("Invalid scan continuation");
    }
  } else if (value.throughBlock !== start.endBlock) throw new Error("Invalid scan checkpoint");
  let prev = { ...start };
  for (const row of value.rows) {
    assertRow(row);
    if (
      !after(row, prev) ||
      row.metadata.length > 2 + INLINE_METADATA_BYTES * 2 ||
      row.blockNumber > start.endBlock ||
      (value.nextCursor && after(row, value.nextCursor))
    ) {
      throw new Error("Out-of-order or out-of-range saved announcement");
    }
    prev = { ...prev, nextBlock: row.blockNumber, afterLogIndex: row.logIndex };
  }
  if (buildScanEnvelope(value.id, value.rows) !== value.envelope)
    throw new Error("Saved scan envelope differs from its announcements");
}

export function tokenHint(metadata: Hex): Address | null {
  if (metadata.length !== 116 || metadata.slice(4, 12).toLowerCase() !== "a9059cbb") return null;
  const addr = getAddress("0x" + metadata.slice(12, 52));
  return /^0x0{40}$/.test(addr) ? null : addr;
}

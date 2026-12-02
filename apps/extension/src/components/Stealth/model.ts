import { formatUnits, getAddress, isAddress, parseUnits } from "viem";

import { ANNOUNCER_START_BLOCK, PINNED_TOKEN } from "@/chrome/stealth/deployment";

export const USDC = PINNED_TOKEN.address;
export const DEPLOY_BLOCK = ANNOUNCER_START_BLOCK;
export type Asset = "eth" | `0x${string}`;
export type Balance = { asset: Asset; amount: string };
export type AnnouncementLocation = { transactionHash: string; blockNumber: number; logIndex: number };
export type Match = AnnouncementLocation & {
  additionalAnnouncements?: AnnouncementLocation[];
  account: string;
  stealthAddress: string;
  ephemeralPubKey: string;
  metadata: string;
  balances: Balance[];
};
export type VaultRequest = {
  from?: string;
  kind?: string;
  intent?: import("@/chrome/stealth/vaultFlow").StealthVaultIntent;
  maxFeeWei?: string;
  id: string;
  envelope: string;
  ownDestination?: boolean;
  uncertainHash?: string;
};
export type ScanResult =
  { done: true; throughBlock: number } | { more: true; throughBlock: number } | { id: string; envelope: string; throughBlock: number };
export function completedScanMessage(finalizedBlock: number, firstBlock: number | null, appliedResponse: boolean) {
  const end = finalizedBlock.toLocaleString();
  if (appliedResponse) return `LocalVault response applied. Scan finished through finalized Sepolia block ${end}.`;
  if (firstBlock !== null && firstBlock > finalizedBlock)
    return `Your Sepolia endpoint has finalized through block ${end}. The next block to scan is ${firstBlock.toLocaleString()}. Choose Scan now after it finalizes.`;
  const range = firstBlock === null ? `through block ${end}` : `from block ${firstBlock.toLocaleString()} through ${end}`;
  return `Scanned finalized Sepolia blocks ${range}. No stealth announcements to copy in this range. For a later announcement, choose Scan now after its block finalizes.`;
}
export type Submission = { hash: string; status: string };

export function assetLabel(asset: string) {
  if (asset === "eth") return "ETH";
  return asset.toLowerCase() === USDC.toLowerCase() ? "USDC" : "raw units";
}
export function assetDecimals(asset: string) {
  return asset === "eth" ? 18 : asset.toLowerCase() === USDC.toLowerCase() ? 6 : 0;
}
export function rawAmount(input: string, asset: Asset): string {
  const text = input.trim();
  const decimals = assetDecimals(asset);
  if (
    text.length > 100 ||
    !/^\d+(?:\.\d+)?$/.test(text) ||
    (text.split(".")[1]?.length ?? 0) > decimals
  ) {
    throw new Error(
      decimals
        ? `Enter a positive amount with up to ${decimals} decimal places.`
        : "Enter a positive whole number of raw token units.",
    );
  }
  const value = parseUnits(text, decimals);
  if (value <= 0n || value >= 1n << 256n) throw new Error("Amount is outside the supported range.");
  return value.toString();
}
export function displayAmount(amount: string, asset: string) {
  return `${formatUnits(BigInt(amount), assetDecimals(asset))} ${assetLabel(asset)}`;
}
export function customAsset(input: string): Asset {
  if (!isAddress(input) || /^0x0{40}$/i.test(input))
    throw new Error("Enter a valid token contract address.");
  return getAddress(input) as `0x${string}`;
}
export function parseBlock(value: string) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < DEPLOY_BLOCK) {
    throw new Error(`Enter a block at or after ${DEPLOY_BLOCK}.`);
  }
  return Number(value);
}

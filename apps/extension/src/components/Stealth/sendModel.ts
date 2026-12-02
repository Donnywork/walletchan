import { isAddress, parseGwei } from "viem";
import type { Asset } from "./model";

export function isRegistryRecipient(text: string) {
  return isAddress(text) || /^[^:\s./]+(?:\.[^:\s./]+)+$/u.test(text);
}

export type FeeTier = "slow" | "normal" | "fast" | "custom";

export function parseFees(gasTier: FeeTier, maxFee: string, tip: string) {
  if (gasTier !== "custom") return { gasTier };
  const valid = (gwei: string) => gwei.length <= 80 && /^\d+(?:\.\d{1,9})?$/.test(gwei);
  if (!valid(maxFee) || !valid(tip)) return null;
  const max = parseGwei(maxFee);
  const priority = parseGwei(tip);
  if (max <= 0n || max >= 1n << 256n || priority > max) return null;
  return { gasTier, maxFeePerGas: max.toString(), maxPriorityFeePerGas: priority.toString() };
}

export function paymentStepLabel(label: string) {
  if (label === "Fund withdrawal gas") return "Send ETH for network fees";
  if (label === "Publish ERC-5564 announcement") return "Post payment notice";
  if (label === "Execute atomic payment and announcement") return "Send payment and post notice";
  return label;
}

export interface SendPreview {
  offlineRequest?: {envelope: string; index: number};
  id: string;
  accountId: string;
  asset: Asset;
  amount: string;
  transferData?: string;
  topUpWei: string;
  atomic: boolean;
  stealthAddress: string;
  maximumFees: string;
  insufficientBalance?: boolean;
  retryFeesPaid?: string;
  gasTier?: FeeTier;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
  status: "review" | "pending" | "confirmed";
  steps: {
    label: string;
    status: string;
    gas: string;
    hash?: string;
    blockNumber?: string;
    attempts?: { hash: string; fee: string }[];
  }[];
}

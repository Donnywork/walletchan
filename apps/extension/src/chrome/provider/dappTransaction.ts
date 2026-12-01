import { parseProviderChainId } from "./chainBoundary";
import { MAX_HEX_DATA_CHARS } from "./limits";
import { validateTransactionPayload } from "./transactionValidation";

interface DappTransaction {
  from?: string;
  to?: string | null;
  data?: string;
  value?: string;
  chainId?: number;
  gas?: string;
  gasPrice?: string;
  maxFeePerGas?: string;
  maxPriorityFeePerGas?: string;
}

// Normalize aliases before validating the original JSON-RPC fields. Both
// dapp transports use this before constructing a pending transaction.
export function normalizeDappTransaction(raw: unknown):
  { valid: true; tx: DappTransaction } | { valid: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, error: "Invalid transaction request" };
  }
  const { input, type, accessList, ...candidate } = raw as Record<string, unknown>;
  if (type !== undefined && parseProviderChainId(type) !== 2) {
    return { valid: false, error: "Unsupported transaction type for eth_sendTransaction" };
  }
  const has1559Fees = candidate.maxFeePerGas != null || candidate.maxPriorityFeePerGas != null;
  if (candidate.gasPrice != null && (type !== undefined || has1559Fees)) {
    return { valid: false, error: "Transaction mixes legacy and EIP-1559 fees" };
  }
  if (accessList !== undefined && (!Array.isArray(accessList) || accessList.length !== 0)) {
    return { valid: false, error: "Transaction access lists are not supported" };
  }
  if (input !== undefined) {
    if (typeof input !== "string" || input.length > MAX_HEX_DATA_CHARS) {
      return { valid: false, error: "Transaction input is invalid or too large" };
    }
    if (candidate.data !== undefined && (typeof candidate.data !== "string" ||
      candidate.data.length !== input.length || candidate.data.toLowerCase() !== input.toLowerCase())) {
      return { valid: false, error: "Transaction input and data disagree" };
    }
    candidate.data = input;
  }
  if (candidate.chainId !== undefined) {
    const chainId = parseProviderChainId(candidate.chainId);
    if (chainId === null) return { valid: false, error: "Transaction chainId is invalid" };
    candidate.chainId = chainId;
  }
  const validation = validateTransactionPayload(candidate);
  if (!validation.valid) return { valid: false, error: validation.error ?? "Invalid transaction request" };
  return { valid: true, tx: candidate as DappTransaction };
}

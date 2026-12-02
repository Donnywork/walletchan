import type { VaultReceipt } from "@/chrome/stealth/vaultFlow";

export type CheckedReceipt = VaultReceipt & { hash: string; balanceRefreshFailed?: boolean };

export function receiptMessage(result?: CheckedReceipt) {
  if (!result) return "Check the saved transaction hash for its current Sepolia receipt.";
  if (result.status === "pending") {
    if (result.receipt === "mined") {
      const outcome = result.execution === "success" ? "Succeeded" : "Reverted";
      return `${outcome} in block ${result.blockNumber}. Your RPC has finalized through block ${result.finalizedBlock}. Check again after finality advances.`;
    }
    if (result.receipt === "noncanonical")
      return "The receipt’s block hash differs from the canonical Sepolia block. Check again.";
    return "Your RPC has no receipt for this hash yet. Check again after the next block.";
  }
  const outcome =
    result.status === "confirmed" ? "Transaction confirmed on Sepolia." : "Transaction reverted on Sepolia.";
  return result.balanceRefreshFailed
    ? outcome + " Open the sending address and refresh its balance."
    : outcome;
}

import { sepolia } from "viem/chains";
import { readStealthNonceClaims } from "../stealth/submissions";
import { getTxHistoryPage, type TxHistoryCursor } from "../txHistoryStorage";
import type { Hex } from "viem";

/** Call inside the wallet operation lock before writing either journal's durable claim. */
export async function assertNonceAvailable(
  chainId: number,
  from: string,
  nonce: number,
  recoverStealthHash?: Hex,
) {
  const conflict = () =>
    new Error(
      "Another transaction already uses this nonce. Wait for the RPC nonce to advance, then confirm again.",
    );
  let cursor: TxHistoryCursor | null = null;
  do {
    const page = await getTxHistoryPage({ ownerAddress: from, chainId, cursor, limit: 100 });
    if (page.items.some((row) => row.txHash && row.status !== "dropped" && row.tx.nonce === nonce))
      throw conflict();
    cursor = page.nextCursor;
  } while (cursor);
  if (chainId !== sepolia.id) return;
  const submissions = await readStealthNonceClaims();
  if (
    submissions.some(
      (row) =>
        row.from.toLowerCase() === from.toLowerCase() &&
        row.nonce === nonce &&
        (row.status !== "pending" || row.hash.toLowerCase() !== recoverStealthHash?.toLowerCase()),
    )
  ) {
    throw conflict();
  }
}

import { getPendingTxRequestById, removePendingTxRequest } from "../requests/pendingTxStorage";
import { runPendingRequestResolution } from "../requests/pendingRequestResolution";
import { writeProviderResult } from "../requests/pendingRequestTerminalization";
import { removeSessionItems } from "../session/storage";
import type { TransactionResult } from "../transactions/runtime";
import { getTxById, updateTxInHistory } from "../txHistoryStorage";

/** Mark the outbox delivered only after the provider result is durable. */
export async function publishLocalVaultResult(txId: string, result: TransactionResult) {
  await writeProviderResult(`txResult:${txId}`, { ...result });
  await updateTxInHistory(txId, { localVaultResultPending: undefined });
}

/** Used for both definite node refusals and local failures before egress. */
export async function recordLocalVaultFailure(txId: string, error: string) {
  await updateTxInHistory(txId, {
    status: "failed", completedAt: Date.now(), error,
    txHash: undefined, broadcastUncertain: false, localVaultResultPending: true,
  });
  if (await getPendingTxRequestById(txId)) await removePendingTxRequest(txId);
  await removeSessionItems(`localVaultRequest:${txId}`).catch(() => undefined);
  await publishLocalVaultResult(txId, { success: false, error });
}

/** Replay only result delivery after worker interruption. Never repeat the POST. */
export async function recoverLocalVaultResult(txId: string) {
  return runPendingRequestResolution({
    family: "transaction", requestId: txId, action: "confirm", conflictResult: () => false,
    resolve: async () => {
      const row = await getTxById(txId);
      if (row?.accountType !== "localVault" || !row.localVaultResultPending) return true;
      // Dispatch always follows durable prompt removal. If the prompt still
      // exists, interruption happened before the POST could start.
      if (await getPendingTxRequestById(txId) || !row.txHash) {
        await recordLocalVaultFailure(txId, row.error || "LocalVault submission stopped before broadcast");
        return true;
      }
      await publishLocalVaultResult(txId, { success: true, txHash: row.txHash });
      return true;
    },
  });
}

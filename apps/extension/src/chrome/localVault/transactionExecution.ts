/**
 * LocalVault copy-paste signing for one pending transaction, in two calls:
 *
 * 1. prepare: build the exact unsigned EIP-1559 transaction (nonce, gas,
 *    fees), keep it in session storage, and return the request envelope.
 * 2. submit: verify the pasted response against that stored request,
 *    re-check authority, chain and nonce, then journal and send the bytes.
 *
 * Signing can take minutes, longer than an MV3 worker may live, so the
 * prepared request is stored instead of held in memory. It contains no
 * secret. The private key never enters WalletChan.
 */
import {
  getAddress,
  serializeTransaction,
  type Hex,
  type TransactionSerializableEIP1559,
} from "viem";
import { getAccountById } from "../accountStorage";
import { attachClearSignedMetaToHistory } from "../clearSignedMetaSnapshot";
import { startReceiptPolling } from "../forceInclusion/receiptPoller";
import { WALLET_SECRET_OPERATION_LOCK_KEY, withStorageLock } from "../storageLock";
import { enforcePendingRequestAuthorizationAtConfirmation } from "../requests/pendingRequestLifecycle";
import {
  beginPendingRequestEffectLease,
  guardPendingRequestEffectLease,
} from "../requests/pendingRequestResolution";
import {
  getPendingTxRequestById,
  removePendingTxRequest,
  type PendingTxRequest,
} from "../requests/pendingTxStorage";
import {
  getSessionItems,
  removeSessionItems,
  setSessionItems,
} from "../session/storage";
import type { GasOverrides } from "../transactions/localExecution";
import { processingTxIds } from "../transactions/runtime";
import { addTxToHistory, getTxById, getTxHistoryPage, updateTxInHistory, type TxHistoryCursor } from "../txHistoryStorage";
import type { LocalVaultAccount } from "../types";
import {
  buildSignTransactionRequest,
  createLocalVaultRequestId,
  parseLocalVaultResponse,
  verifyLocalVaultSignedTransaction,
} from "./envelope";
import { localVaultUnsupportedReason, validLocalVaultGasLimit } from "./policy";
import { captureLocalVaultAuthority, captureLocalVaultSession } from "./authority";
import { localVaultRpc } from "./broadcast";
import { publishLocalVaultResult, recordLocalVaultFailure } from "./resultJournal";

type PrepareResult =
  | { success: true; envelope: string }
  | { success: false; error: string };
type SubmitResult =
  | { success: true; txHash: string }
  | { success: false; error: string };

interface StoredLocalVaultRequest {
  version: 1;
  id: string;
  txId: string;
  sessionBinding: string;
  accountId: string;
  from: string;
  chainId: number;
  nonce: number;
  unsignedTx: Hex;
  gasOverrides: GasOverrides;
}

const requestKey = (txId: string) => `localVaultRequest:${txId}`;

async function readStoredRequest(txId: string): Promise<StoredLocalVaultRequest | null> {
  const key = requestKey(txId);
  const stored = (await getSessionItems<StoredLocalVaultRequest>(key))[key];
  return stored && stored.version === 1 && stored.txId === txId ? stored : null;
}

/** Shared checks for both calls: pinned LocalVault account and M1 policy. */
async function loadLocalVaultPending(
  txId: string,
): Promise<
  | { ok: true; pending: PendingTxRequest; account: LocalVaultAccount }
  | { ok: false; error: string }
> {
  const pending = await getPendingTxRequestById(txId);
  if (!pending) return { ok: false, error: "Transaction request not found" };
  if (pending.walletConnect || pending.origin.startsWith("walletconnect:")) {
    return { ok: false, error: "WalletConnect is unavailable for LocalVault accounts" };
  }
  if (pending.accountType !== "localVault" || !pending.accountId) {
    return { ok: false, error: "Transaction is not pinned to a LocalVault account" };
  }
  const account = await getAccountById(pending.accountId);
  if (
    !account ||
    account.type !== "localVault" ||
    account.address.toLowerCase() !== pending.accountAddress?.toLowerCase() ||
    account.address.toLowerCase() !== pending.tx.from.toLowerCase()
  ) {
    return { ok: false, error: "Pending request account is no longer available" };
  }
  const unsupported = localVaultUnsupportedReason(pending);
  if (unsupported) return { ok: false, error: unsupported };
  return { ok: true, pending, account };
}

async function assertNonceAvailable(chainId: number, from: string, nonce: number) {
  let cursor: TxHistoryCursor | null = null;
  do {
    const page = await getTxHistoryPage({ ownerAddress: from, chainId, cursor, limit: 100 });
    if (page.items.some(row => row.txHash && row.status !== "dropped" && row.tx.nonce === nonce)) {
      throw new Error("Another transaction already uses this nonce. Wait for the RPC nonce to advance, then confirm again.");
    }
    cursor = page.nextCursor;
  } while (cursor);
}

export async function handlePrepareLocalVaultTransaction(
  txId: string,
  gasOverrides?: GasOverrides,
): Promise<PrepareResult> {
  try {
    // The review screen's fee picker always supplies the reviewed gas values.
    if (!gasOverrides) return { success: false, error: "Gas fees are not ready yet" };
    if (!validLocalVaultGasLimit(gasOverrides.gasLimit)) {
      return { success: false, error: "LocalVault requires a gas limit of at least 21000" };
    }
    const session = await captureLocalVaultSession();
    const loaded = await loadLocalVaultPending(txId);
    if (!loaded.ok) return { success: false, error: loaded.error };
    const { pending, account } = loaded;
    const authorization = await enforcePendingRequestAuthorizationAtConfirmation(
      "transaction",
      pending,
    );
    if (!authorization.authorized) return { success: false, error: authorization.error };

    const authority = await captureLocalVaultAuthority(pending, account, session.assertCurrent);
    const { client } = await localVaultRpc(pending.tx.chainId);
    const from = getAddress(account.address);
    const nonce = await client.getTransactionCount({ address: from, blockTag: "pending" });
    const unsigned: TransactionSerializableEIP1559 = {
      type: "eip1559",
      chainId: pending.tx.chainId,
      nonce,
      to: getAddress(pending.tx.to!),
      value: BigInt(pending.tx.value || "0"),
      data: "0x",
      gas: BigInt(gasOverrides.gasLimit),
      maxFeePerGas: BigInt(gasOverrides.maxFeePerGas),
      maxPriorityFeePerGas: BigInt(gasOverrides.maxPriorityFeePerGas),
      accessList: [],
    };
    // Also rejects a priority fee above the max fee.
    const unsignedTx = serializeTransaction(unsigned);
    const id = createLocalVaultRequestId();
    const stored: StoredLocalVaultRequest = {
      version: 1,
      id,
      txId,
      sessionBinding: session.binding,
      accountId: account.id,
      from,
      chainId: pending.tx.chainId,
      nonce,
      unsignedTx,
      gasOverrides,
    };
    await withStorageLock(WALLET_SECRET_OPERATION_LOCK_KEY, async () => {
      await assertNonceAvailable(stored.chainId, from, nonce);
      await authority.revalidate();
      await setSessionItems({ [requestKey(txId)]: stored });
    });
    return {
      success: true,
      envelope: buildSignTransactionRequest({ id, chainId: stored.chainId, from, unsignedTx }),
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to prepare LocalVault request",
    };
  }
}

export async function handleSubmitLocalVaultResponse(
  txId: string,
  responseText: unknown,
  pollReceipt = startReceiptPolling,
): Promise<SubmitResult> {
  if (processingTxIds.has(txId)) {
    return { success: false, error: "Transaction already being processed" };
  }
  processingTxIds.add(txId);
  let effectGuard: ReturnType<typeof guardPendingRequestEffectLease> | null = null;
  let requestCommitted = false;
  try {
    const session = await captureLocalVaultSession();
    const loaded = await loadLocalVaultPending(txId);
    if (!loaded.ok) return { success: false, error: loaded.error };
    const { pending, account } = loaded;
    const authority = await captureLocalVaultAuthority(pending, account, session.assertCurrent);
    const stored = await readStoredRequest(txId);
    if (!stored || stored.sessionBinding !== session.binding || stored.accountId !== account.id ||
        stored.from.toLowerCase() !== account.address.toLowerCase() ||
        stored.chainId !== pending.tx.chainId) {
      return { success: false, error: "Request expired. Click Edit, then Confirm to create a new one." };
    }

    // 1. The response must answer this request and carry a valid signature.
    const response = parseLocalVaultResponse(
      typeof responseText === "string" ? responseText : "",
    );
    if (response.id !== stored.id) {
      return { success: false, error: "This response belongs to a different request" };
    }
    if (response.kind === "error") {
      return { success: false, error: `LocalVault returned an error: ${response.message || response.code}` };
    }
    await verifyLocalVaultSignedTransaction({
      unsignedTx: stored.unsignedTx,
      from: stored.from,
      signedTx: response.signedTx,
      hash: response.hash,
    });

    // One signed submit per sender/chain at a time, including its RPC reads.
    const effectLease = beginPendingRequestEffectLease("internalOperation", `localVault:${stored.chainId}:${stored.from.toLowerCase()}`);
    if (!effectLease) return { success: false, error: "Another submission or wallet reset is in progress" };
    effectGuard = guardPendingRequestEffectLease(effectLease);
    const rpc = await localVaultRpc(stored.chainId, () => {
      authority.assertCurrent();
      effectGuard!.beginEffect();
    });
    const [rpcChainId, currentNonce] = await Promise.all([
      rpc.client.getChainId(),
      rpc.client.getTransactionCount({ address: getAddress(stored.from), blockTag: "pending" }),
    ]);
    if (rpcChainId !== stored.chainId) {
      return { success: false, error: "The selected RPC is not on Sepolia" };
    }
    if (currentNonce !== stored.nonce) {
      await removeSessionItems(requestKey(txId));
      return {
        success: false,
        error: "The account nonce changed since this request was created. Click Edit, then Confirm to create a new one.",
      };
    }
    const authorization = await enforcePendingRequestAuthorizationAtConfirmation(
      "transaction",
      pending,
    );
    if (!authorization.authorized) return { success: false, error: authorization.error };

    // Claim the durable nonce and check identity in the same order as wallet
    // lock and account removal. A lagging pending RPC count cannot release it.
    await withStorageLock(WALLET_SECRET_OPERATION_LOCK_KEY, async () => {
      await assertNonceAvailable(stored.chainId, stored.from, stored.nonce);
      const latest = await readStoredRequest(txId);
      if (latest?.id !== stored.id) throw new Error("LocalVault request expired or changed");
      if (await getTxById(txId)) throw new Error("Transaction already recorded");
      await authority.revalidate();
      const gas = stored.gasOverrides;
      // The journal is also the durable nonce reservation. A worker killed
      // immediately after the POST leaves a receipt-pollable record.
      const intent = {
        id: txId, status: "pending", txHash: response.hash,
        broadcastUncertain: true, localVaultResultPending: true,
        tx: {
          ...pending.tx, nonce: stored.nonce, gas: gas.gasLimit,
          gasPrice: undefined, maxFeePerGas: gas.maxFeePerGas,
          maxPriorityFeePerGas: gas.maxPriorityFeePerGas,
        },
        origin: pending.origin, favicon: pending.favicon, chainName: pending.chainName,
        chainId: stored.chainId, createdAt: pending.timestamp,
        accountType: "localVault", accountId: account.id,
      } as const;
      await addTxToHistory(intent);
      requestCommitted = true;
      await removePendingTxRequest(txId);
      await removeSessionItems(requestKey(txId));
      await authority.revalidate();
      const outcome = await rpc.broadcast(response.signedTx, response.hash);
      if (outcome === "accepted") {
        await updateTxInHistory(txId, { broadcastUncertain: false }).catch(() => {
          // Receipt recovery can still observe the verified hash.
        });
      }
      effectGuard!.settleEffect(); // The durable hash owns further recovery.
    });
    const result = { success: true, txHash: response.hash } as const;
    requestCommitted = false; // Dispatched. Only the journal/receipt path owns the outcome now.
    await publishLocalVaultResult(txId, result).catch(() => {
      console.warn("[localVault] Result delivery will resume on worker restart");
    });
    pollReceipt(txId, response.hash, stored.chainId);
    attachClearSignedMetaToHistory(txId, { ...pending.tx, to: pending.tx.to ?? undefined }, stored.chainId);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : "LocalVault transaction failed";
    effectGuard?.settleEffect();
    if (requestCommitted) {
      await recordLocalVaultFailure(txId, message);
    }
    return { success: false, error: message };
  } finally {
    effectGuard?.releaseIfSafe();
    processingTxIds.delete(txId);
  }
}

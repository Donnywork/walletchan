import { keccak256, stringToHex } from "viem";
import { validateSiwePersonalSignRequest } from "@/lib/siwe";
import { getTabAccount } from "../accountStorage";
import { messageRequest, verifyMessageReply } from "../localVault/personalMessage";
import { getPendingSignatureRequestById, deliverOfflineSignature } from "../requests/pendingSignatureStorage";
import {
  capturePendingRequestAuthorizationCommitSnapshot,
  validatePendingRequestAuthorization,
} from "../requests/pendingRequestLifecycle";
import { runPendingRequestResolution } from "../requests/pendingRequestResolution";
import { pendingSignatureHistoryEntry } from "../signatureHistory/model";
import {
  assertSignatureHistorySession,
  commitSignatureHistory,
  discardSignatureHistory,
  prepareSignatureHistory,
} from "../signatureHistory/repository";
import { WALLET_SECRET_OPERATION_LOCK_KEY, withStorageLock } from "../storageLock";
import { matchedDappAddress } from "./dappAddress";
import type { StealthSession } from "./session";

export async function dappMessage(s: StealthSession, msg: Record<string, unknown>) {
  const account = s.account;
  if (account.type !== "localVault" || !account.stealthParentId || typeof msg.sigId !== "string")
    throw new Error("Select a linked stealth address");
  const sigId = msg.sigId;
  const pending = await getPendingSignatureRequestById(sigId);
  if (
    !pending ||
    pending.accountType !== "localVault" ||
    pending.accountId !== account.id ||
    pending.accountAddress?.toLowerCase() !== s.address.toLowerCase() ||
    pending.stealthParentId !== account.stealthParentId ||
    pending.signature.chainId !== 11155111 ||
    pending.signature.method !== "personal_sign" ||
    pending.tabId === undefined ||
    !pending.senderOrigin ||
    pending.walletConnect ||
    pending.trustedInternal
  )
    throw new Error("This Sepolia dapp message is no longer available");
  const snapshot = await capturePendingRequestAuthorizationCommitSnapshot(pending);
  const check = async () => {
    const current = await getPendingSignatureRequestById(sigId);
    if (
      JSON.stringify(current) !== JSON.stringify(pending) ||
      (await getTabAccount(pending.tabId!))?.id !== account.id
    )
      throw new Error("Dapp request or selected account changed");
    const auth = await validatePendingRequestAuthorization("signature", pending);
    if (!auth.authorized || !snapshot.isCurrent()) throw new Error("Dapp connection changed");
    await s.current();
    s.auth.assertCurrent();
  };
  await check();
  const match = await matchedDappAddress(account);
  const validation = validateSiwePersonalSignRequest("personal_sign", pending.signature.params, {
    origin: pending.senderOrigin,
    signerAddress: account.address,
    connectedChainId: 11155111,
  });
  if (!validation.ok) throw new Error(validation.error);
  // A deterministic session-bound ID allows the same offline exchange to survive worker suspension.
  const id = keccak256(
    stringToHex(
      JSON.stringify([
        s.auth.binding,
        pending.id,
        pending.timestamp,
        pending.senderOrigin,
        account.id,
        pending.signature,
      ]),
    ),
  ).slice(2, 34);
  const request = messageRequest(match, JSON.stringify(pending.signature), true, id);
  if (msg.action === "prepareDappMessage") return { envelope: request.envelope };
  if (typeof msg.response !== "string") throw new Error("Paste the LocalVault response");
  const signature = await verifyMessageReply(request, msg.response);
  const result = await runPendingRequestResolution({
    family: "signature",
    requestId: sigId,
    action: "confirm",
    conflictResult: () => "Another window is resolving this request",
    resolve: async () => {
      try {
        await withStorageLock(WALLET_SECRET_OPERATION_LOCK_KEY, async () => {
          await check();
          await matchedDappAddress(account);
          const history = await prepareSignatureHistory(pendingSignatureHistoryEntry(pending, account));
          await commitSignatureHistory(history);
          try {
            await check();
            assertSignatureHistorySession(history);
            if (!snapshot.isCurrent()) throw new Error("Dapp connection changed");
            await deliverOfflineSignature(pending, signature, () => {
              s.auth.assertCurrent();
              assertSignatureHistorySession(history);
              if (!snapshot.isCurrent()) throw new Error("Dapp connection changed");
            });
          } catch (err) {
            await discardSignatureHistory(history.id);
            throw err;
          }
        });
        return "";
      } catch (err) {
        return err instanceof Error ? err.message : "Could not deliver the signature";
      }
    },
  });
  if (result) throw new Error(result);
  return { delivered: true };
}

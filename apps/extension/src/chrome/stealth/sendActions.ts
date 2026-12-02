import { isAddress, type Address, type TransactionSerializableEIP1559 } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { WALLET_SECRET_OPERATION_LOCK_KEY, withStorageLock } from "../storage/lock";
import { resolveLocalSwapPrivateKey } from "../transactions/swaps/accountPolicy";
import { prepareSend, publicSend, reviseSend, refreshOfflineTransferGas, type PreparedSend, type SendInput } from "./send";
import { paymentData } from "./transferData";
import { LOCAL_VAULT_PAYMENT_DATA_BYTES } from "../../lib/transactionData";
import { assertNonceAvailable } from "../localVault/nonceReservation";
import { matchedDappAddress } from "./dappAddress";
import { offlinePaymentRequest, verifyPaymentReply } from "./offlinePayment";
import { paymentProof } from "./paymentProof";
import { runSend } from "./sendExecution";
import type { StealthSession } from "./session";

export async function sendAction(session: StealthSession, m: Record<string, unknown>) {
  const { account, address } = session;
  const offline = account.type === "localVault";
  if (!offline && account.type !== "privateKey" && account.type !== "seedPhrase")
    throw Error("Choose a LocalVault, private-key or seed account for a stealth send");
  const data = (m.action === "prepareSend" || m.action === "sendFunds") ? paymentData(m.asset, m.transferData) : undefined;
  if (offline && data && (data.length - 2) / 2 > LOCAL_VAULT_PAYMENT_DATA_BYTES)
    throw Error(`LocalVault payment data must fit within ${LOCAL_VAULT_PAYMENT_DATA_BYTES} bytes.`);
  if (m.action === "sendFunds")
    return (await import("./sendFunds")).readSendFunds(session.client(), address, m.asset, data);
  if (offline && m.atomic === true) throw Error("LocalVault signs each payment step separately");
  const id = m.id;
  return withStorageLock("stealth-send:" + address.toLowerCase(), async () => {
    const current = await session.current();
    if (m.action === "prepareSend") {
      if (
        typeof m.recipient !== "string" ||
        typeof m.asset !== "string" ||
        (m.asset !== "eth" && !isAddress(m.asset)) ||
        typeof m.amount !== "string" ||
        typeof m.atomic !== "boolean"
      )
        throw Error("Invalid payment request");
      const input: SendInput = {
        recipient: m.recipient,
        asset: m.asset as "eth" | Address,
        amount: m.amount,
        transferData: data,
        atomic: m.atomic,
        fees: m.fees as SendInput["fees"],
      };
      const draft = await prepareSend(session.client(), account.id, address, input);
      await session.update((s) => s.pendingSends.push(draft));
      return publicSend(draft);
    }
    const draft = current.pendingSends.find(
      (s) => s.id === id && s.accountId === account.id && s.account === address,
    );
    if (!draft) throw Error("Payment is no longer available for this account");
    if (m.action === "reviseSend") {
      if (typeof m.atomic !== "boolean") throw Error("Invalid payment mode");
      const revised = await reviseSend(session.client(), draft, m.atomic, m.fees as SendInput["fees"]);
      await session.update((s) => {
        const index = s.pendingSends.findIndex((row) => row.id === id && row.status === "review");
        if (index < 0) throw Error("This payment review has changed");
        // A new review ID invalidates confirmations from another open window.
        s.pendingSends[index] = revised;
      });
      return publicSend(revised);
    }
    if (m.action === "cancelSend" || m.action === "dismissSend") {
      if (m.action === "dismissSend" && draft.status !== "confirmed")
        throw Error("Only a confirmed payment receipt can be dismissed");
      if (m.action === "cancelSend" && draft.status !== "review")
        throw Error("Only unsubmitted reviews can be cancelled");
      await session.update((s) => {
        if (m.action === "dismissSend") {
          const proof = paymentProof(draft);
          if (proof) {
            s.paymentProofs ??= [];
            if (!s.paymentProofs.some(p=>p.announcement === proof.announcement)) s.paymentProofs.push(proof);
          }
        }
        s.pendingSends = s.pendingSends.filter((row) => row.id !== id);
      });
      return { id };
    }
    if (m.action !== "confirmSend" && m.action !== "resumeSend" && m.action !== "pollSend")
      throw Error("Unknown payment action");
    if (draft.status === "confirmed") return publicSend(draft);
    if ((draft.status === "review") !== (m.action === "confirmSend"))
      throw Error("Review the saved payment status before continuing");
    if (m.action === "pollSend" && draft.steps.find(step => step.status !== "confirmed")?.status !== "pending")
      return publicSend(draft);
    if (
      current.pendingSends.some(
        (row) => row.id !== id && row.account === address && row.status === "pending",
      )
    )
      throw Error("Finish the account’s pending payment before starting another");
    const retry = draft.steps.find((step) => step.status === "reverted");
    if (retry?.hash !== m.retryHash)
      throw Error("Review the updated payment status and total fee before retrying");
    let offlineRequest: {envelope: string; index: number} | undefined;
    let response = m.response;
    if (response !== undefined && (!offline || typeof response !== "string" || m.action === "pollSend"))
      throw Error("Invalid offline payment response");
    const signingDraft = offline && draft.status === "review" && response === undefined
      ? await refreshOfflineTransferGas(session.client(), draft)
      : draft;
    if (signingDraft !== draft) {
      await session.update((s) => {
        const index = s.pendingSends.findIndex(row => row.id === id && row.status === "review");
        if (index < 0) throw Error("This payment review has changed");
        s.pendingSends[index] = signingDraft;
      });
    }
    const child = offline && account.stealthParentId ? await matchedDappAddress(account) : undefined;

    const result = await runSend(session.client(), signingDraft, {
      pollPendingReceipt: m.action === "pollSend",
      assertCurrent: async () => {
        await session.current();
      },
      save: async (next, claim) => {
        const persist = () => session.update((s) => {
          const i = s.pendingSends.findIndex(
            (row) => row.id === next.id && row.account === next.account,
          );
          if (i < 0) throw Error("Payment was cleared during approval");
          s.pendingSends[i] = structuredClone(next);
        });
        if (offline && claim) {
          await withStorageLock(WALLET_SECRET_OPERATION_LOCK_KEY, async () => {
            await session.current();
            await assertNonceAvailable(11155111, address, claim.nonce, claim.recoveringHash);
            await persist();
          });
        } else await persist();
      },
      ...(offline ? {
        offlineSign: async (tx: TransactionSerializableEIP1559, index: number, payment: PreparedSend) => {
          await session.current();
          const request = offlinePaymentRequest(payment, tx, index, session.auth.binding, current.networkId,
            child && {account: child.account, ephemeralPubKey: child.ephemeralPubKey});
          if (typeof response === "string") {
            const signed = await verifyPaymentReply(request, address, response);
            response = undefined;
            return signed;
          }
          offlineRequest = {envelope: request.envelope, index};
          return null;
        },
      } : {
        sign: async (tx: TransactionSerializableEIP1559) => {
          await session.current();
          const key = await resolveLocalSwapPrivateKey(account);
          if (!key) throw Error("Wallet must be unlocked");
          const signer = privateKeyToAccount(key);
          if (signer.address !== address)
            throw Error("The unlocked signer does not match this account");
          session.auth.assertCurrent();
          return signer.signTransaction(tx);
        },
      }),
    });
    return { ...publicSend(result), offlineRequest };
  });
}

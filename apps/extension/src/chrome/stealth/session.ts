import { getAddress, parseTransaction, type Address } from "viem";
import { getAccountById } from "../accountStorage";
import { assertLocalAccountEffectBinding } from "../accounts/localEffectBoundary";
import { captureLocalVaultSession } from "../localVault/authority";
import { paymentProof } from "./paymentProof";
import { publicSend } from "./send";
import { publicScanBatch } from "./scanState";
import { createStealthClient } from "./rpc";
import { readStealthState, updateStealthState } from "./repository";

export async function openStealthSession(accountId: unknown) {
  if (typeof accountId !== "string") throw new Error("Select your WalletChan account");
  const auth = await captureLocalVaultSession();
  const account = await getAccountById(accountId);
  if (!account) throw new Error("WalletChan account no longer exists");
  const state = await readStealthState();
  auth.assertCurrent();
  const address: Address = getAddress(account.address);
  const current = async () => {
    await assertLocalAccountEffectBinding(account);
    const now = await readStealthState();
    if (now.networkId !== state.networkId) throw new Error("Stealth network configuration changed");
    auth.assertCurrent();
    return now;
  };
  return {
    account,
    address,
    state,
    auth,
    current,
    client: () => createStealthClient(state, current, auth.assertCurrent),
    update: <T>(change: Parameters<typeof updateStealthState<T>>[1]) =>
      updateStealthState(auth.assertCurrent, (now) => {
        if (now.networkId !== state.networkId) throw new Error("Stealth network configuration changed");
        return change(now);
      }),
  };
}

export type StealthSession = Awaited<ReturnType<typeof openStealthSession>>;

export function walletStateView({ state, address, account, auth }: StealthSession) {
  const sameOwner = (row: { account: string }) => row.account.toLowerCase() === address.toLowerCase();
  const draft = state.vaultDrafts.find(
    (d) =>
      d.accountId === account.id &&
      (d.uncertainHash || (d.networkId === state.networkId && d.session === auth.binding)),
  );
  const tx = draft && parseTransaction(draft.request.unsignedTx);
  const maxFeeWei = tx && String((tx.gas ?? 0n) * (tx.maxFeePerGas ?? 0n));
  const matches = account.type === "localVault" ? state.matches.filter(sameOwner) : [];
  const proofs = [
    ...(state.paymentProofs ?? []),
    ...state.pendingSends.flatMap((send) => paymentProof(send) ?? []),
  ];
  const receivedProofs = proofs.filter((p) =>
    matches.some(
      (m) =>
        m.stealthAddress.toLowerCase() === p.address.toLowerCase() &&
        [m, ...(m.additionalAnnouncements ?? [])].some(
          (row) => row.transactionHash.toLowerCase() === p.announcement.toLowerCase(),
        ),
    ),
  );
  return {
    receivedProofs,
    enabled: state.enabled,
    rpcUrl: state.rpcUrl,
    startBlock: state.startBlock,
    checkpoint: state.checkpoint,
    pendingScan:
      account.type === "localVault" && state.pendingScan ? publicScanBatch(state.pendingScan) : null,
    hasMoreScanBlocks: account.type === "localVault" && !!state.cursor,
    scanProgress:
      account.type === "localVault" && state.cursor
        ? { nextBlock: state.cursor.nextBlock, endBlock: state.cursor.endBlock }
        : null,
    matches,
    pendingSends: state.pendingSends.filter((s) => s.accountId === account.id).map(publicSend),
    withdrawals: state.submissions.filter(sameOwner),
    pendingVault: draft && {
      id: draft.request.id,
      from: draft.request.from,
      kind: draft.request.intent.kind,
      intent: draft.request.intent,
      maxFeeWei,
      envelope: draft.request.envelope,
      ownDestination: draft.ownDestination,
      uncertainHash: draft.uncertainHash,
    },
  };
}

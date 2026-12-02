import {
  encodeAbiParameters,
  encodeEventTopics,
  erc20Abi,
  getAddress,
  keccak256,
  numberToHex,
  TransactionNotFoundError,
  TransactionReceiptNotFoundError,
  type Hex,
  type TransactionReceipt,
  type TransactionSerializableEIP1559,
} from "viem";
import { releaseUnpublishedNonce, reserveNextObservedNonce } from "../forceInclusion/nonceManager";
import { ANNOUNCER, announcerAbi, assertStealthDeployments } from "./deployment";
import type { StealthClient } from "./rpc";
import { checkRecipientCode } from "./transferData";
import { activeBatchDelegate, assertSend, coversPayment, paymentCalls, type PreparedSend } from "./send";

type Signer =
  | { sign: (tx: TransactionSerializableEIP1559) => Promise<Hex>; offlineSign?: never }
  | { offlineSign: (tx: TransactionSerializableEIP1559, index: number, payment: PreparedSend) => Promise<Hex | null>; sign?: never };

type Effects = Signer & {
  save: (s: PreparedSend, claim?: {nonce: number; recoveringHash?: Hex}) => Promise<void>;
  assertCurrent: () => Promise<void>;
  /** A receipt poll can advance a mined payment, but only an explicit Resume may repost a missing hash. */
  pollPendingReceipt?: boolean;
};

function verifyEffects(s: PreparedSend, index: number, receipt: TransactionReceipt) {
  const expectTransfer = s.asset !== "eth" && (s.atomic || index === 1);
  if (expectTransfer) {
    const event = encodeEventTopics({
      abi: erc20Abi,
      eventName: "Transfer",
      args: { from: s.account, to: s.stealthAddress },
    });
    if (
      !receipt.logs.some(
        (log) =>
          log.address.toLowerCase() === s.asset.toLowerCase() &&
          event.every((t, i) => log.topics[i]?.toLowerCase() === t) &&
          log.data.toLowerCase() === numberToHex(BigInt(s.amount), { size: 32 }),
      )
    ) {
      throw Error(
        "Mined token call did not emit the reviewed Transfer. Inspect the saved hash before proceeding",
      );
    }
  }
  if (s.atomic || index === s.steps.length - 1) {
    const event = encodeEventTopics({
      abi: announcerAbi,
      eventName: "Announcement",
      args: { schemeId: 1n, stealthAddress: s.stealthAddress, caller: s.account },
    });
    const expectedData = encodeAbiParameters(
      [{ type: "bytes" }, { type: "bytes" }],
      [s.ephemeralPublicKey, s.metadata],
    );
    if (
      !receipt.logs.some(
        (log) =>
          getAddress(log.address) === ANNOUNCER &&
          log.data.toLowerCase() === expectedData.toLowerCase() &&
          event.every((t, i) => log.topics[i]?.toLowerCase() === t),
      )
    )
      throw Error("Mined call is missing its ERC-5564 announcement");
  }
}

/** Journal the signed hash and nonce before dispatch. A recovered missing transaction is
 * re-created with identical bytes. A new nonce is allocated only after a mined revert. */
export async function runSend(client: StealthClient, draft: PreparedSend, effects: Effects) {
  const send = structuredClone(draft);
  assertSend(send);
  if (send.status === "confirmed") return send;
  await effects.assertCurrent();
  await assertStealthDeployments(client);
  if (send.status === "review") {
    if (!(await coversPayment(client, send))) throw Error("Insufficient ETH for payment and maximum fees");
    delete send.insufficientBalance;
  }
  const calls = paymentCalls(send);
  send.status = "pending";
  for (const [i, step] of send.steps.entries()) {
    const call = calls[i];
    let receipt: TransactionReceipt | null = null;
    if (step.hash && step.status !== "reverted") {
      receipt = await client.getTransactionReceipt({ hash: step.hash }).catch((error) => {
        if (!(error instanceof TransactionReceiptNotFoundError)) throw error;
        return null;
      });
      if (!receipt && step.status === "confirmed")
        throw Error("A prior receipt disappeared. Verify the saved transaction before continuing");
      if (!receipt && effects.pollPendingReceipt && step.status === "pending") return send;
    }
    if (!receipt) {
      let seen = false;
      if (step.status === "pending" && step.hash) {
        seen = await client
          .getTransaction({ hash: step.hash })
          .then((tx) => tx.hash === step.hash)
          .catch((error) => {
            if (!(error instanceof TransactionNotFoundError)) throw error;
            return false;
          });
      }
      if (!seen) {
        if (i === 0 && (send.transferData || (call.label === "Send ETH" && step.gas === "21000")))
          await checkRecipientCode(client, send.stealthAddress);
        if (send.atomic && (await activeBatchDelegate(client, send.account)) !== send.delegate)
          throw Error("EIP-7702 delegation changed. Review the atomic send again");
        const pending = await client.getTransactionCount({
          address: send.account,
          blockTag: "pending",
        });
        const recovering = step.status === "pending";
        if (recovering && pending > step.nonce!)
          throw Error("A transaction consumed the saved nonce. Check its hash before resuming");
        const nonce = recovering
          ? step.nonce!
          : effects.offlineSign ? pending : reserveNextObservedNonce(send.account, 11155111, pending);
        let signed: Hex | null;
        let hash: Hex;
        try {
          const tx: TransactionSerializableEIP1559 = {
            type: "eip1559",
            chainId: 11155111,
            nonce,
            to: call.to,
            value: call.value,
            data: call.data,
            gas: BigInt(step.gas),
            maxFeePerGas: BigInt(send.maxFeePerGas),
            maxPriorityFeePerGas: BigInt(send.maxPriorityFeePerGas),
          };
          signed = effects.offlineSign ? await effects.offlineSign(tx, i, send) : await effects.sign(tx);
          if (signed === null) {
            return send.steps.every(step => step.status === "ready") ? draft : send;
          }
          hash = keccak256(signed);
          if (recovering && hash !== step.hash)
            throw Error("Recovered signature differs from the journaled hash");
          Object.assign(step, { nonce, hash, status: "pending" });
          await effects.save(send, {nonce, recoveringHash: recovering ? hash : undefined});
        } catch (error) {
          if (!recovering && !effects.offlineSign) releaseUnpublishedNonce(send.account, 11155111, nonce);
          throw error;
        }
        await effects.assertCurrent();
        const returned = await client.sendRawTransaction({ serializedTransaction: signed });
        if (returned.toLowerCase() !== hash)
          throw Error(
            "Unexpected transaction hash from the configured RPC; resume using the saved hash",
          );
      }
      try {
        receipt = await client.waitForTransactionReceipt({
          hash: step.hash!,
          timeout: 60_000,
          checkReplacement: false,
        });
      } catch (error) {
        if (error instanceof Error && error.name === "WaitForTransactionReceiptTimeoutError")
          return send;
        throw error;
      }
    }
    if (
      receipt.transactionHash.toLowerCase() !== step.hash ||
      getAddress(receipt.from) !== send.account ||
      !receipt.to ||
      getAddress(receipt.to) !== call.to
    )
      throw Error("Receipt does not match the signed payment step");
    if (receipt.status !== "success" && receipt.status !== "reverted")
      throw Error("Unknown receipt status");
    if (receipt.status === "reverted") {
      const fee = receipt.gasUsed * receipt.effectiveGasPrice;
      step.attempts = [...(step.attempts ?? []), { hash: step.hash!, fee: fee.toString() }];
      send.maximumFees = (BigInt(send.maximumFees) + fee).toString();
      step.status = "reverted";
      await effects.save(send);
      return send;
    }
    verifyEffects(send, i, receipt);
    if (step.status === "confirmed" && step.blockNumber === receipt.blockNumber.toString()) continue;
    step.status = "confirmed";
    step.blockNumber = receipt.blockNumber.toString();
    if (i === send.steps.length - 1) send.status = "confirmed";
    await effects.save(send);
  }
  return send;
}

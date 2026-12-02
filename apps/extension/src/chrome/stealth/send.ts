import {
  encodeFunctionData,
  erc20Abi,
  getAddress,
  isAddress,
  numberToHex,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { estimateFeeTiers } from "../gas/feeEstimator";
import type { ERC5792Call } from "../erc5792Types";
import { encodeBatchCalls, omitOuterValueForEip7702 } from "../batch/batchTxEncoding";
import { createLocalVaultRequestId } from "../localVault/envelope";
import { ANNOUNCER, PINNED_TOKEN, announcerAbi, assertStealthDeployments } from "./deployment";
import { WITHDRAW_GAS } from "./gasPolicy";
import { lookupRecipient } from "./registry";
import type { StealthClient } from "./rpc";
import { buildStealthPayment } from "./sdk";
import { checkRecipientCode, paymentData, verifyRecipientKey } from "./transferData";
import { assertTokenTransferSimulation } from "./tokenPreflight";

type Asset = "eth" | Address;
export interface SendInput {
  recipient: string;
  asset: Asset;
  amount: string;
  transferData?: Hex;
  atomic: boolean;
  fees?: {
    gasTier: "slow" | "normal" | "fast" | "custom";
    maxFeePerGas?: string;
    maxPriorityFeePerGas?: string;
  };
}
export interface SendStep {
  label: string;
  gas: string;
  status: "ready" | "pending" | "confirmed" | "reverted";
  nonce?: number;
  hash?: Hex;
  blockNumber?: string;
  attempts?: { hash: Hex; fee: string }[];
}
export interface PreparedSend {
  id: string;
  accountId: string;
  account: Address;
  asset: Asset;
  amount: string;
  transferData?: Hex;
  atomic: boolean;
  recipientPublicKey?: Hex;
  delegate?: Address;
  stealthAddress: Address;
  ephemeralPublicKey: Hex;
  metadata: Hex;
  topUpWei: string;
  insufficientBalance?: boolean;
  gasTier?: NonNullable<SendInput["fees"]>["gasTier"];
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
  maximumFees: string;
  status: "review" | "pending" | "confirmed";
  steps: SendStep[];
}

const roundStep = 100_000_000_000_000n;
export function withdrawalTopUp(withdrawGas: bigint, base: bigint, tip: bigint) {
  if (withdrawGas <= 0n)
    throw Error("Complete the Sepolia transfer gas measurement before sending tokens");
  return ((withdrawGas * (2n * base + tip) + roundStep - 1n) / roundStep) * roundStep;
}
function uint(value: unknown, allowZero = false): bigint {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,77})$/.test(value))
    throw Error("Invalid base-unit amount");
  const n = BigInt(value);
  if ((!allowZero && n === 0n) || n >= 1n << 256n) throw Error("Amount outside supported range");
  return n;
}
const batchAbi = [
  {
    type: "function",
    name: "supportsExecutionMode",
    stateMutability: "view",
    inputs: [{ type: "bytes32" }],
    outputs: [{ type: "bool" }],
  },
] as const;
const batchMode = "0x0100000000000000000000000000000000000000000000000000000000000000";
export async function activeBatchDelegate(client: StealthClient, address: Address) {
  const code = await client.getCode({ address });
  if (!code || !/^0xef0100[0-9a-f]{40}$/i.test(code)) {
    throw Error(
      "To send everything in one transaction, your account needs a one-time EIP-7702 delegation on Sepolia. You can use the separate transactions shown here or open Account settings → Configure EIP-7702 delegation.",
    );
  }
  const delegate = getAddress("0x" + code.slice(8));
  if (
    delegate === zeroAddress ||
    !(await client.readContract({
      address: delegate,
      abi: batchAbi,
      functionName: "supportsExecutionMode",
      args: [batchMode],
    }))
  ) {
    throw Error("This account’s delegation cannot send the payment and notice together. Use separate transactions.");
  }
  return delegate;
}
type Payment = Pick<
  PreparedSend,
  | "asset"
  | "amount"
  | "transferData"
  | "stealthAddress"
  | "topUpWei"
  | "ephemeralPublicKey"
  | "metadata"
  | "atomic"
  | "account"
>;
export function paymentCalls(payment: Payment) {
  const { asset, amount, stealthAddress, topUpWei, ephemeralPublicKey, metadata } = payment;
  const calls: { label: string; to: Address; data: Hex; value: bigint }[] = [
    {
      label: asset === "eth" ? "Send ETH" : "Fund withdrawal gas",
      to: stealthAddress,
      data: payment.transferData ?? "0x",
      value: BigInt(asset === "eth" ? amount : topUpWei),
    },
  ];
  if (asset !== "eth")
    calls.push({
      label: "Transfer token",
      to: asset,
      value: 0n,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "transfer",
        args: [stealthAddress, BigInt(amount)],
      }),
    });
  calls.push({
    label: "Publish ERC-5564 announcement",
    to: ANNOUNCER,
    value: 0n,
    data: encodeFunctionData({
      abi: announcerAbi,
      functionName: "announce",
      args: [1n, stealthAddress, ephemeralPublicKey, metadata],
    }),
  });
  if (!payment.atomic) return calls;
  const batch = omitOuterValueForEip7702(
    encodeBatchCalls(
      calls.map<ERC5792Call>((c) => ({
        to: getAddress(c.to) as Hex,
        data: c.data,
        value: numberToHex(c.value),
      })),
      payment.account,
    ),
  );
  return [
    {
      label: "Execute atomic payment and announcement",
      to: getAddress(batch.to),
      data: batch.data as Hex,
      value: BigInt(batch.value),
    },
  ];
}

/** Review and the native MAX estimate use identical per-step gas headroom. */
export async function estimatePaymentGas(
  client: StealthClient, account: Address, call: ReturnType<typeof paymentCalls>[number],
  fees?: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
) {
  const tx = { account, to: getAddress(call.to), data: call.data, value: call.value, ...fees };
  if (call.label === "Send ETH" && tx.data === "0x") {
    const code = await client.getCode({ address: tx.to, blockTag: "pending" });
    if (!code || code === "0x") {
      // Some providers return a large padded estimate. Confirm the exact gas
      // allowance against pending state before offering it on this network.
      try {
        await client.call({ ...tx, gas: 21_000n, blockTag: "pending" });
        return 21_000n;
      } catch {
        // Use the provider's estimate if the fixed allowance cannot be verified.
      }
    }
  }
  const estimate = await client.estimateGas(tx);
  return (estimate * 120n + 99n) / 100n;
}

/** Recheck legacy oversized ETH quotes when issuing an unsigned LocalVault request.
 * Only a lower verified gas allowance changes. Offline responses bind to the exact bytes. */
export async function refreshOfflineTransferGas(client: StealthClient, draft: PreparedSend) {
  if (draft.status !== "review" || draft.atomic || draft.asset !== "eth" || draft.transferData)
    return draft;
  const transfer = draft.steps[0];
  const previous = BigInt(transfer.gas);
  if (previous <= 100_000n) return draft;
  const maxFeePerGas = BigInt(draft.maxFeePerGas);
  const gas = await estimatePaymentGas(client, draft.account, paymentCalls(draft)[0], {
    maxFeePerGas, maxPriorityFeePerGas: BigInt(draft.maxPriorityFeePerGas),
  });
  if (gas >= previous) return draft;
  const updated: PreparedSend = {
    ...draft,
    steps: [{ ...transfer, gas: gas.toString() }, ...draft.steps.slice(1)],
    maximumFees: (BigInt(draft.maximumFees) - (previous - gas) * maxFeePerGas).toString(),
  };
  assertSend(updated);
  return updated;
}

export function assertSend(s: PreparedSend): void {
  if (
    !s ||
    !/^[0-9a-f]{32}$/i.test(s.id) ||
    !s.accountId ||
    !isAddress(s.account) ||
    !isAddress(s.stealthAddress) ||
    !/^0x0[23][a-f0-9]{64}$/i.test(s.ephemeralPublicKey) ||
    typeof s.atomic !== "boolean" ||
    (s.insufficientBalance !== undefined && typeof s.insufficientBalance !== "boolean") ||
    (s.gasTier !== undefined && !["slow", "normal", "fast", "custom"].includes(s.gasTier)) ||
    (s.atomic ? !s.delegate || !isAddress(s.delegate) : s.delegate !== undefined) ||
    !["review", "pending", "confirmed"].includes(s.status) ||
    !Array.isArray(s.steps) ||
    (s.asset !== "eth" && (!isAddress(s.asset) || s.asset === zeroAddress))
  )
    throw Error("Invalid saved stealth send");
  const data = paymentData(s.asset, s.transferData);
  if (data !== s.transferData) throw Error("Invalid saved ETH transaction data");
  if (data) verifyRecipientKey(s.stealthAddress, s.recipientPublicKey);
  else if (s.recipientPublicKey) throw Error("Unexpected recipient public key");
  const amount = uint(s.amount),
    topUp = uint(s.topUpWei, true),
    cap = uint(s.maxFeePerGas),
    tip = uint(s.maxPriorityFeePerGas, true);
  const metadata = s.metadata?.toLowerCase();
  const identifier =
    s.asset === "eth" ? "eeeeeeee" + "ee".repeat(20) : "a9059cbb" + s.asset.slice(2).toLowerCase();
  if (
    !/^0x[0-9a-f]{114}$/.test(metadata) ||
    metadata.slice(4) !== identifier + numberToHex(amount, { size: 32 }).slice(2) ||
    tip > cap ||
    (s.asset === "eth" ? topUp !== 0n : topUp === 0n || topUp % roundStep !== 0n)
  )
    throw Error("Invalid saved stealth payment fields");
  if (s.atomic && s.asset !== "eth" && s.asset.toLowerCase() !== PINNED_TOKEN.address.toLowerCase())
    throw Error("Atomic payment requires ETH or Sepolia USDC");
  const calls = paymentCalls(s);
  if (calls.length !== s.steps.length) throw Error("Invalid saved payment steps");
  let total = 0n,
    incomplete = false;
  for (const [i, step] of s.steps.entries()) {
    const limit = uint(step.gas);
    if (
      limit < 21000n ||
      step.label !== calls[i].label ||
      !["ready", "pending", "confirmed", "reverted"].includes(step.status) ||
      (incomplete && step.status !== "ready") ||
      (s.status === "review" && step.status !== "ready") ||
      (step.blockNumber !== undefined &&
        (step.status !== "confirmed" || typeof step.blockNumber !== "string" ||
          !/^(0|[1-9][0-9]{0,19})$/.test(step.blockNumber))) ||
      (step.status === "ready"
        ? step.nonce !== undefined || step.hash !== undefined
        : !Number.isSafeInteger(step.nonce) ||
          step.nonce! < 0 ||
          !/^0x[\da-f]{64}$/i.test(step.hash ?? ""))
    )
      throw Error("Invalid saved step execution");
    if (step.status !== "confirmed") incomplete = true;
    if (step.attempts !== undefined) {
      if (!Array.isArray(step.attempts) || !step.attempts.length || s.status === "review")
        throw Error("Invalid payment retry history");
      const hashes = new Set();
      for (const attempt of step.attempts) {
        const fee = uint(attempt.fee, true);
        if (
          !/^0x[0-9a-f]{64}$/i.test(attempt.hash) ||
          hashes.has(attempt.hash) ||
          fee > cap * limit
        )
          throw Error("Invalid reverted attempt");
        total += fee;
        hashes.add(attempt.hash);
      }
    }
    if (step.status === "reverted" && step.attempts?.at(-1)?.hash !== step.hash)
      throw Error("Missing reverted fee record");
    total += cap * limit;
  }
  if (s.maximumFees !== total.toString() || (s.status === "confirmed") === incomplete)
    throw Error("Invalid saved payment totals or status");
}

export async function prepareSend(
  client: StealthClient,
  accountId: string,
  account: Address,
  input: SendInput,
  withdrawGas = WITHDRAW_GAS,
): Promise<PreparedSend> {
  const amount = uint(input.amount);
  const transferData = paymentData(input.asset, input.transferData);
  if (
    typeof input.recipient !== "string" ||
    typeof input.atomic !== "boolean" ||
    (input.asset !== "eth" && (!isAddress(input.asset) || input.asset === zeroAddress))
  )
    throw Error("Invalid stealth payment");
  await assertStealthDeployments(client);
  const meta = await lookupRecipient(client, input.recipient.trim());
  const asset = input.asset === "eth" ? "eth" : getAddress(input.asset);
  const payment = buildStealthPayment(meta, asset === "eth" ? null : asset, amount, !!transferData);
  return quoteSend(
    client,
    { accountId, account, asset, amount: amount.toString(), transferData, ...payment },
    input.atomic,
    input.fees,
    withdrawGas,
  );
}

type PaymentIdentity = Pick<
  PreparedSend,
  "accountId" | "account" | "asset" | "amount" | "transferData" | "recipientPublicKey" | "stealthAddress" | "ephemeralPublicKey" | "metadata"
>;

export async function reviseSend(
  client: StealthClient,
  draft: PreparedSend,
  atomic: boolean,
  fees?: SendInput["fees"],
) {
  if (draft.status !== "review") throw Error("Only unsigned payments can be edited");
  await assertStealthDeployments(client);
  return quoteSend(
    client,
    draft,
    atomic,
    fees ?? {
      gasTier: draft.gasTier ?? "custom",
      maxFeePerGas: draft.maxFeePerGas,
      maxPriorityFeePerGas: draft.maxPriorityFeePerGas,
    },
    WITHDRAW_GAS,
  );
}

async function quoteSend(
  client: StealthClient,
  payment: PaymentIdentity,
  atomic: boolean,
  feesInput: SendInput["fees"],
  withdrawGas: bigint,
) {
  const { accountId, account, asset, stealthAddress, ephemeralPublicKey, metadata } = payment;
  const amount = BigInt(payment.amount);
  if (payment.transferData) await checkRecipientCode(client, stealthAddress);
  if (atomic && asset !== "eth" && asset.toLowerCase() !== PINNED_TOKEN.address.toLowerCase()) {
    throw Error(
      "Atomic batches require a token that reverts on failure. Choose ordered send for an unknown token",
    );
  }
  const prices = await estimateFeeTiers(client, 11155111);
  if (!prices || prices.baseFee <= 0n) throw Error("Sepolia RPC did not provide current EIP-1559 fees");
  const base = prices.baseFee;
  const tier = feesInput?.gasTier ?? "normal";
  if (!["slow", "normal", "fast", "custom"].includes(tier)) throw Error("Unknown gas tier");
  const selected = prices.tiers[tier === "normal" || tier === "custom" ? "standard" : tier];
  const tip =
    tier === "custom" ? uint(feesInput?.maxPriorityFeePerGas, true) : selected.maxPriorityFeePerGas;
  const cap = tier === "custom" ? uint(feesInput?.maxFeePerGas) : selected.maxFeePerGas;
  const networkTip = prices.tiers.standard.maxPriorityFeePerGas;
  if (cap < tip || cap < base + tip)
    throw Error("Fee cap must cover the current base fee and priority fee");
  const delegate = atomic ? await activeBatchDelegate(client, account) : undefined;
  const topUp = asset === "eth" ? 0n : withdrawalTopUp(withdrawGas, base, networkTip);
  if (asset !== "eth") {
    const code = await client.getCode({ address: asset });
    if (!code || code === "0x") throw Error("Token address has no deployed contract");
    const tokens = await client.readContract({
      address: asset,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [account],
    });
    if (tokens < amount) throw Error("Insufficient token balance for this payment");
    await assertTokenTransferSimulation(client, {
      account,
      to: asset,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "transfer",
        args: [payment.stealthAddress, amount],
      }),
    });
  }
  const review: PreparedSend = {
    accountId,
    account,
    asset,
    amount: amount.toString(),
    ...(payment.transferData && { transferData: payment.transferData, recipientPublicKey: payment.recipientPublicKey }),
    atomic,
    delegate,
    stealthAddress,
    ephemeralPublicKey,
    metadata,
    gasTier: tier,
    id: createLocalVaultRequestId(),
    maxFeePerGas: cap.toString(),
    maxPriorityFeePerGas: tip.toString(),
    topUpWei: topUp.toString(),
    steps: [],
    maximumFees: "0",
    status: "review",
  };
  let fees = 0n;
  for (const c of paymentCalls(review)) {
    const gas = await estimatePaymentGas(client, account, c, { maxFeePerGas: cap, maxPriorityFeePerGas: tip });
    review.steps.push({ label: c.label, status: "ready", gas: gas.toString() });
    fees += gas * cap;
  }
  review.maximumFees = fees.toString();
  if (!(await coversPayment(client, review))) review.insufficientBalance = true;
  assertSend(review);
  return review;
}

export async function coversPayment(client: StealthClient, review: PreparedSend) {
  const balance = await client.getBalance({ address: review.account, blockTag: "pending" });
  return (
    balance >=
    BigInt(review.maximumFees) + BigInt(review.asset === "eth" ? review.amount : review.topUpWei)
  );
}

export function publicSend(s: PreparedSend) {
  const {
    id,
    accountId,
    asset,
    amount,
    transferData,
    atomic,
    stealthAddress,
    topUpWei,
    maximumFees,
    gasTier,
    insufficientBalance,
    maxFeePerGas,
    maxPriorityFeePerGas,
    status,
  } = s;
  return {
    id,
    accountId,
    asset,
    amount,
    transferData,
    atomic,
    stealthAddress,
    topUpWei,
    maximumFees,
    gasTier,
    insufficientBalance,
    maxFeePerGas,
    maxPriorityFeePerGas,
    status,
    retryFeesPaid: s.steps
      .flatMap((step) => step.attempts ?? [])
      .reduce((fees, attempt) => fees + BigInt(attempt.fee), 0n)
      .toString(),
    steps: s.steps.map(({ label, gas, status, hash, attempts, blockNumber }) => ({
      label,
      gas,
      status,
      hash,
      attempts,
      blockNumber,
    })),
  };
}

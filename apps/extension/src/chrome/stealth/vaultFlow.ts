import {
  encodeFunctionData,
  erc20Abi,
  getAddress,
  isAddress,
  parseTransaction,
  serializeTransaction,
  TransactionReceiptNotFoundError,
  type Address,
  type Hex,
} from "viem";
import { sepolia } from "viem/chains";
import {
  buildSignTransactionRequest,
  createLocalVaultRequestId,
  parseLocalVaultResponse,
  verifyLocalVaultSignedTransaction,
} from "../localVault/envelope";
import { REGISTRY, assertStealthDeployments, registryAbi } from "./deployment";
import type { StealthClient } from "./rpc";
import { parseMetaAddress } from "./sdk";
import { assertTokenTransferSimulation } from "./tokenPreflight";
import { REGISTER_GAS_CEILING, STEALTH_WITHDRAW_GAS_CEILING } from "./gasPolicy";

import { swapCall, type SwapIntent } from "./swap";

export type StealthVaultIntent =
  | SwapIntent
  | { kind: "register"; account: Address; metaAddress: string }
  | {
      kind: "withdraw";
      account: Address;
      stealthAddress: Address;
      ephemeralPubKey: Hex;
      recipient: Address;
      asset: "eth" | Address;
      amount: string;
    };

export interface PreparedStealthVaultRequest {
  id: string;
  intent: StealthVaultIntent;
  envelope: string;
  from: Address;
  unsignedTx: Hex;
  nonce: number;
}

function address(value: unknown): Address {
  if (typeof value !== "string" || !isAddress(value)) throw new Error("Invalid Sepolia address");
  return getAddress(value);
}

function vaultCall(intent: StealthVaultIntent): {
  from: Address;
  to: Address;
  data: Hex;
  value: bigint;
  stealth?: { account: Address; ephemeralPubKey: Hex };
} {
  const account = address(intent.account);
  if (intent.kind === "register") {
    return {
      from: account,
      to: REGISTRY,
      value: 0n,
      data: encodeFunctionData({
        abi: registryAbi,
        functionName: "registerKeys",
        args: [1n, parseMetaAddress(intent.metaAddress)],
      }),
    };
  }
  if (intent.kind === "swap" || intent.kind === "approve") return swapCall(intent);
  if (intent.kind !== "withdraw") throw new Error("Unsupported stealth action");
  const recipient = address(intent.recipient);

  if (!/^0x0[23][0-9a-fA-F]{64}$/.test(intent.ephemeralPubKey)) {
    throw new Error("Invalid compressed ephemeral public key");
  }
  if (typeof intent.amount !== "string" || !/^[1-9][0-9]{0,77}$/.test(intent.amount)) {
    throw new Error("Transfer amount must be a positive integer in base units");
  }
  const amount = BigInt(intent.amount);
  if (amount >= 1n << 256n) throw new Error("Transfer amount exceeds uint256");
  const from = address(intent.stealthAddress);
  const stealth = { account, ephemeralPubKey: intent.ephemeralPubKey };
  if (intent.asset === "eth") return { from, to: recipient, data: "0x", value: amount, stealth };
  return {
    from,
    to: address(intent.asset),
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [recipient, amount],
    }),
    value: 0n,
    stealth,
  };
}

export async function prepareStealthVaultRequest(
  client: StealthClient,
  intent: StealthVaultIntent,
  ceiling = intent.kind === "register"
    ? REGISTER_GAS_CEILING
    : intent.kind === "withdraw"
      ? STEALTH_WITHDRAW_GAS_CEILING
      : 0n,
): Promise<PreparedStealthVaultRequest> {
  const call = vaultCall(intent);
  await assertStealthDeployments(client);
  const [nonce, fees, gas, balance] = await Promise.all([
    client.getTransactionCount({ address: call.from, blockTag: "pending" }),
    client.estimateFeesPerGas({ type: "eip1559" }),
    client.estimateGas({ account: call.from, to: call.to, value: call.value, data: call.data }),
    client.getBalance({ address: call.from, blockTag: "pending" }),
  ]);
  if (intent.kind === "withdraw" && intent.asset !== "eth") {
    const tokens = await client.readContract({
      address: call.to,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [call.from],
      blockTag: "pending",
    });
    if (tokens < BigInt(intent.amount)) throw new Error("Transfer exceeds this address’s token balance");
    await assertTokenTransferSimulation(client, {
      account: call.from,
      to: call.to,
      data: call.data,
    });
  }
  // The offline vault can have a tighter personal gas limit. Keep the RPC estimate intact.
  if (gas < 21_000n) throw new Error("Invalid Sepolia gas estimate");
  if (ceiling > 0n && gas > ceiling) {
    throw new Error(`RPC gas estimate ${gas} exceeds the measured LocalVault gas ceiling ${ceiling}`);
  }
  if (balance < call.value + gas * fees.maxFeePerGas) {
    throw new Error("Insufficient Sepolia ETH for this transaction and its maximum network fee");
  }
  const unsignedTx = serializeTransaction({
    type: "eip1559",
    chainId: sepolia.id,
    nonce,
    to: call.to,
    data: call.data,
    value: call.value,
    gas,
    maxFeePerGas: fees.maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    accessList: [],
  });
  const id = createLocalVaultRequestId();
  const envelope = buildSignTransactionRequest({
    id,
    chainId: sepolia.id,
    from: call.from,
    unsignedTx,
    stealth: call.stealth,
  });
  return { id, intent, from: call.from, unsignedTx, nonce, envelope };
}

/** Validate persisted intent together with the envelope that was presented for approval. */
export function assertPreparedStealthVaultRequest(prepared: PreparedStealthVaultRequest) {
  const call = vaultCall(prepared.intent);
  const { id, from, unsignedTx, nonce, envelope } = prepared;
  if (
    !/^[0-9a-f]{32}$/.test(id) ||
    typeof unsignedTx !== "string" ||
    unsignedTx.length > 2 + 2 * 8192 ||
    from !== call.from ||
    !Number.isSafeInteger(nonce) ||
    nonce < 0
  ) {
    throw new Error("Invalid saved LocalVault request");
  }
  const tx = parseTransaction(unsignedTx);
  if (
    tx.type !== "eip1559" ||
    tx.chainId !== sepolia.id ||
    tx.nonce !== nonce ||
    (tx.gas ?? 0n) < 21_000n ||
    (tx.maxFeePerGas ?? 0n) <= 0n ||
    (tx.maxPriorityFeePerGas ?? 0n) > (tx.maxFeePerGas ?? 0n) ||
    tx.r !== undefined ||
    tx.s !== undefined ||
    tx.yParity !== undefined ||
    !tx.to ||
    getAddress(tx.to) !== call.to ||
    (tx.value ?? 0n) !== call.value ||
    (tx.data ?? "0x").toLowerCase() !== call.data.toLowerCase() ||
    tx.accessList?.length ||
    serializeTransaction(tx).toLowerCase() !== unsignedTx.toLowerCase() ||
    buildSignTransactionRequest({
      id,
      chainId: sepolia.id,
      from,
      unsignedTx,
      stealth: call.stealth,
    }) !== envelope
  )
    throw new Error("The saved transaction does not match the stealth action");
}

/**
 * The caller serializes approval for this sender and checks session authority.
 * Before the only raw POST, recordHash must durably claim this sender and nonce.
 * A lost reply leaves the hash available for an explicit receipt check.
 */
export async function verifyAndBroadcastStealthVaultRequest(
  client: StealthClient,
  prepared: PreparedStealthVaultRequest,
  responseText: string,
  recordHash: (hash: Hex) => Promise<void>,
): Promise<Hex> {
  assertPreparedStealthVaultRequest(prepared);
  const response = parseLocalVaultResponse(responseText);
  if (response.id !== prepared.id) throw new Error("LocalVault response belongs to another request");
  if (response.kind === "error") throw new Error("LocalVault refused this request");
  await verifyLocalVaultSignedTransaction({
    ...response,
    unsignedTx: prepared.unsignedTx,
    from: prepared.from,
  });
  await assertStealthDeployments(client);
  const nonce = await client.getTransactionCount({ address: prepared.from, blockTag: "pending" });
  if (nonce !== prepared.nonce)
    throw new Error("The sender nonce changed. Prepare and approve a fresh request.");
  if (
    prepared.intent.kind === "swap" &&
    (await client.getBlock({ blockTag: "latest" })).timestamp >= BigInt(prepared.intent.deadline)
  )
    throw new Error("This swap quote expired. Discard the request and get a new quote.");
  await recordHash(response.hash);
  try {
    const hash = await client.request(
      { method: "eth_sendRawTransaction", params: [response.signedTx] },
      { retryCount: 0 },
    );
    if (hash.toLowerCase() === response.hash.toLowerCase()) return response.hash;
  } catch {
    // A node or proxy can accept the POST and lose its response.
  }
  throw new Error(`Submission outcome unknown. Check the saved transaction hash ${response.hash}.`);
}

export type VaultReceipt =
  | { status: "confirmed" | "reverted" }
  | { status: "pending"; receipt: "missing" | "noncanonical" }
  | {
      status: "pending";
      receipt: "mined";
      execution: "success" | "reverted";
      blockNumber: string;
      finalizedBlock: string;
    };

export async function stealthVaultReceipt(client: StealthClient, hash: Hex): Promise<VaultReceipt> {
  if ((await client.getChainId()) !== sepolia.id)
    throw new Error("The stealth RPC must serve Ethereum Sepolia");
  const receipt = await client.getTransactionReceipt({ hash }).catch((error) => {
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  });
  if (!receipt) return { status: "pending", receipt: "missing" };
  if (receipt.transactionHash.toLowerCase() !== hash.toLowerCase())
    throw new Error("The RPC returned a receipt for another transaction");
  if (
    typeof receipt.blockNumber !== "bigint" ||
    receipt.blockNumber < 0n ||
    !/^0x[0-9a-f]{64}$/i.test(receipt.blockHash)
  )
    throw new Error("The RPC returned an invalid receipt block");
  if (receipt.status !== "success" && receipt.status !== "reverted")
    throw new Error("The RPC returned a receipt with an unknown status");

  const finalized = await client.getBlock({ blockTag: "finalized" });
  if (typeof finalized.number !== "bigint" || !finalized.hash)
    throw new Error("Missing finalized Sepolia block");
  if (receipt.blockNumber > finalized.number) {
    return {
      status: "pending",
      receipt: "mined",
      execution: receipt.status,
      blockNumber: receipt.blockNumber.toString(),
      finalizedBlock: finalized.number.toString(),
    };
  }
  const canonical =
    receipt.blockNumber === finalized.number
      ? finalized
      : await client.getBlock({ blockNumber: receipt.blockNumber });
  if (
    canonical.number !== receipt.blockNumber ||
    canonical.hash?.toLowerCase() !== receipt.blockHash.toLowerCase()
  )
    return { status: "pending", receipt: "noncanonical" };
  return { status: receipt.status === "success" ? "confirmed" : "reverted" };
}

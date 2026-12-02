import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  decodeFunctionData,
  erc20Abi,
  keccak256,
  numberToHex,
  parseTransaction,
  TransactionReceiptNotFoundError,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  ANNOUNCER,
  PINNED_TOKEN,
  REGISTRY,
  registryAbi,
} from "../../src/chrome/stealth/deployment";
import type { StealthClient } from "../../src/chrome/stealth/rpc";
import {
  assertPreparedStealthVaultRequest,
  prepareStealthVaultRequest,
  stealthVaultReceipt,
  verifyAndBroadcastStealthVaultRequest,
  type PreparedStealthVaultRequest,
  type StealthVaultIntent,
} from "../../src/chrome/stealth/vaultFlow";

// Runtime bytecode of the two canonical Sepolia deployments, including the registry immutables.
const runtime = JSON.parse(
  readFileSync(new URL("./sepolia-runtime.json", import.meta.url), "utf8"),
);
const vectors = JSON.parse(readFileSync(new URL("./sdk_vectors.json", import.meta.url), "utf8"))
  .vectors[0];
const owner = privateKeyToAccount(
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
);
const stealth = privateKeyToAccount(vectors.stealthPrivateKey);
const recipient = "0x1111111111111111111111111111111111111111";
const register: StealthVaultIntent = {
  kind: "register",
  account: owner.address,
  metaAddress: "st:eth:" + vectors.metaAddress,
};
const withdraw: StealthVaultIntent = {
  kind: "withdraw",
  account: owner.address,
  stealthAddress: stealth.address,
  ephemeralPubKey: vectors.ephemeralPublicKey,
  recipient,
  asset: PINNED_TOKEN.address,
  amount: "1000001",
};

function fixture() {
  const calls: string[] = [];
  const mock = {
    getCode: async ({ address }: { address: string }) =>
      address === ANNOUNCER ? runtime.announcer : runtime.registry,
    getChainId: async () => 11155111,
    getTransactionCount: async () => 0,
    estimateFeesPerGas: async () => ({ maxFeePerGas: 50n, maxPriorityFeePerGas: 1n }),
    estimateGas: async () => 50_002n,
    getBalance: async () => 10n ** 18n,
    getBlock: async ({ blockNumber }: { blockNumber?: bigint }) => ({
      number: blockNumber ?? 7n,
      hash: numberToHex(7, { size: 32 }),
    }),
    readContract: async () => 12_000_000n,
    call: async () => ({ data: numberToHex(1n, { size: 32 }) }),
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => ({
      transactionHash: hash,
      status: "success",
      blockNumber: 7n,
      blockHash: numberToHex(7, { size: 32 }),
    }),
    request: async ({ method, params }: { method: string; params: Hex[] }) => {
      assert.equal(method, "eth_sendRawTransaction");
      calls.push("post");
      return keccak256(params[0]);
    },
  };
  return { calls, mock, client: mock as unknown as StealthClient };
}

async function response(prepared: PreparedStealthVaultRequest, key = stealth) {
  const tx = parseTransaction(prepared.unsignedTx);
  if (tx.type !== "eip1559") throw new Error("unexpected transaction");
  const signedTx = await key.signTransaction(tx);
  return JSON.stringify({ v: 1, id: prepared.id, result: { signedTx, hash: keccak256(signedTx) } });
}

test("build registration, ERC-20 and ETH withdrawals from the human-selected intent", async () => {
  const { client } = fixture();
  for (const intent of [register, withdraw, { ...withdraw, asset: "eth" as const }]) {
    const prepared = await prepareStealthVaultRequest(client, intent);
    assertPreparedStealthVaultRequest(prepared);
    const params = JSON.parse(prepared.envelope).params;
    const tx = parseTransaction(prepared.unsignedTx);
    assert.equal(tx.gas, 50_002n);
    assert.equal(tx.nonce, 0);
    if (intent.kind === "register") {
      assert.equal(tx.to?.toLowerCase(), REGISTRY.toLowerCase());
      assert.deepEqual(decodeFunctionData({ abi: registryAbi, data: tx.data! }), {
        functionName: "registerKeys",
        args: [1n, vectors.metaAddress],
      });
      assert.equal(params.stealth, undefined);
    } else {
      assert.deepEqual(params.stealth, {
        account: owner.address,
        ephemeralPubKey: vectors.ephemeralPublicKey,
      });
      if (intent.asset === "eth") {
        assert.equal(tx.to, recipient);
        assert.equal(tx.value, 1_000_001n);
      } else {
        assert.deepEqual(decodeFunctionData({ abi: erc20Abi, data: tx.data! }), {
          functionName: "transfer",
          args: [recipient, 1_000_001n],
        });
        assert.equal(tx.to?.toLowerCase(), PINNED_TOKEN.address.toLowerCase());
        assert.equal(tx.value ?? 0n, 0n);
      }
    }
  }
});

test("copy-paste requests preserve estimates that fit the measured and personal ceilings", async () => {
  const { client, mock } = fixture();
  for (const intent of [register, withdraw, { ...withdraw, asset: "eth" as const }]) {
    for (const [estimate, ceiling] of [
      [45_000n, 60_000n],
      [60_000n, 60_000n],
      [90_000n, 144_002n],
    ]) {
      mock.estimateGas = async () => estimate;
      const request = await prepareStealthVaultRequest(client, intent, ceiling);
      assert.equal(parseTransaction(request.unsignedTx).gas, estimate);
    }
    mock.estimateGas = async () => 60_001n;
    await assert.rejects(
      prepareStealthVaultRequest(client, intent, 60_000n),
      /estimate 60001 exceeds.*60000/,
    );
  }
});

test("check amounts, owner sends, deployment and sufficient gas and tokens", async () => {
  const f = fixture();
  for (const amount of ["0", "-1", "1.1", (1n << 256n).toString()]) {
    await assert.rejects(prepareStealthVaultRequest(f.client, { ...withdraw, amount }), /amount/);
  }
  const toOwner = await prepareStealthVaultRequest(f.client, { ...withdraw, recipient: owner.address });
  assert.equal(toOwner.from, withdraw.stealthAddress);
  f.mock.getChainId = async () => 1;
  await assert.rejects(prepareStealthVaultRequest(f.client, register), /Sepolia/);
  f.mock.getChainId = async () => 11155111;
  f.mock.call = async () => ({ data: numberToHex(0n, { size: 32 }) });
  await assert.rejects(
    prepareStealthVaultRequest(f.client, withdraw),
    /simulation did not return success/,
  );
  f.mock.readContract = async () => 0n;
  await assert.rejects(prepareStealthVaultRequest(f.client, withdraw), /token balance/);
  f.mock.getBalance = async () => 1n;
  await assert.rejects(prepareStealthVaultRequest(f.client, register), /Insufficient/);
  f.mock.getCode = async () => "0x00";
  await assert.rejects(
    prepareStealthVaultRequest(f.client, register),
    /Unexpected Sepolia contract/,
  );
});

test("journal verified hash before one raw broadcast and recover from a lost reply", async () => {
  const { client, calls, mock } = fixture();
  const p = await prepareStealthVaultRequest(client, withdraw);
  const signed = await response(p);
  const record = async () => {
    calls.push("record");
  };
  const hash = await verifyAndBroadcastStealthVaultRequest(client, p, signed, record);
  assert.equal(hash, JSON.parse(signed).result.hash);
  assert.deepEqual(calls, ["record", "post"]);
  mock.request = async () => {
    calls.push("post");
    throw Error("dropped reply");
  };
  await assert.rejects(
    verifyAndBroadcastStealthVaultRequest(client, p, signed, record),
    /saved transaction hash/,
  );
  assert.deepEqual(await stealthVaultReceipt(client, hash), { status: "confirmed" });
  mock.getTransactionReceipt = async () => {
    throw new TransactionReceiptNotFoundError({ hash });
  };
  assert.deepEqual(await stealthVaultReceipt(client, hash), { status: "pending", receipt: "missing" });
  mock.getTransactionReceipt = async () => ({
    transactionHash: hash,
    status: "reverted",
    blockNumber: 7n,
    blockHash: numberToHex(7, { size: 32 }),
  });
  assert.deepEqual(await stealthVaultReceipt(client, hash), { status: "reverted" });
  assert.deepEqual(calls, ["record", "post", "record", "post"]);
});

test("keep signed recovery through finality and canonical receipt block verification", async () => {
  const { client, mock } = fixture(),
    hash = numberToHex(4, { size: 32 });
  const old = numberToHex(123, { size: 32 }),
    canonical = numberToHex(456, { size: 32 });
  mock.getTransactionReceipt = async () => ({
    transactionHash: hash,
    status: "success",
    blockNumber: 12n,
    blockHash: old,
  });
  mock.getBlock = async () => ({ number: 11n, hash: canonical });
  assert.deepEqual(await stealthVaultReceipt(client, hash), {
    status: "pending", receipt: "mined", execution: "success", blockNumber: "12", finalizedBlock: "11",
  });
  mock.getBlock = async ({ blockNumber }) => ({ number: blockNumber ?? 13n, hash: canonical });
  assert.deepEqual(await stealthVaultReceipt(client, hash), { status: "pending", receipt: "noncanonical" });
  mock.getTransactionReceipt = async () => ({
    transactionHash: hash,
    status: "success",
    blockNumber: 12n,
    blockHash: canonical,
  });
  assert.deepEqual(await stealthVaultReceipt(client, hash), { status: "confirmed" });
});

test("reject response substitutions, stale nonce, changed intent, failed durable journal", async () => {
  const { client, calls, mock } = fixture();
  const p = await prepareStealthVaultRequest(client, withdraw);
  const correct = await response(p),
    other = await response(p, owner);
  const record = async () => {
    calls.push("record");
  };
  await assert.rejects(
    verifyAndBroadcastStealthVaultRequest(client, p, other, record),
    /different address/,
  );
  await assert.rejects(
    verifyAndBroadcastStealthVaultRequest(client, p, correct.replace(p.id, "other"), record),
    /another request/,
  );
  await assert.rejects(
    verifyAndBroadcastStealthVaultRequest(
      client,
      { ...p, intent: { ...withdraw, amount: "2" } },
      correct,
      record,
    ),
    /does not match/,
  );
  mock.getTransactionCount = async () => 1;
  await assert.rejects(
    verifyAndBroadcastStealthVaultRequest(client, p, correct, record),
    /nonce changed/,
  );
  mock.getTransactionCount = async () => 0;
  await assert.rejects(
    verifyAndBroadcastStealthVaultRequest(client, p, correct, async () => {
      throw Error("journal failed");
    }),
    /journal failed/,
  );
  assert.deepEqual(calls, []);
});

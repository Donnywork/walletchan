import { createECDH } from "node:crypto";
import {
  decodeFunctionData,
  decodeFunctionResult,
  encodeEventTopics,
  encodeFunctionData,
  erc20Abi,
  hexToBigInt,
  isAddress,
  keccak256,
  numberToHex,
  parseAbi,
  toBytes,
} from "viem";

// Ethereum Sepolia testnet USDC, https://developers.circle.com/stablecoins/usdc-contract-addresses
export const token = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";
const abi = parseAbi([
  "function registerKeys(uint256 schemeId, bytes stealthMetaAddress)",
  "function stealthMetaAddressOf(address account,uint256 schemeId) view returns (bytes)",
  "function announce(uint256 schemeId,address stealthAddress,bytes ephemeralPubKey,bytes metadata)",
  "function transfer(address to,uint256 amount) returns (bool)",
  "function balanceOf(address owner) view returns (uint256)",
  "event Transfer(address indexed from,address indexed to,uint256 value)",
  "event StealthMetaAddressSet(address indexed registrant,uint256 indexed schemeId,bytes stealthMetaAddress)",
  "event Announcement(uint256 indexed schemeId,address indexed stealthAddress,address indexed caller,bytes ephemeralPubKey,bytes metadata)",
]);
const encode = (functionName, args) => encodeFunctionData({ abi, functionName, args });
const topics = (eventName, args) => encodeEventTopics({ abi, eventName, args });
const lower = (hex) => hex?.toLowerCase();
const hashPattern = /^0x[0-9a-f]{64}$/i;
export const amsterdamTime = 1791294816; // go-ethereum Sepolia chainspec
const samples = ["registration", "tokenFresh", "tokenExisting", "eth", "announce"];
const transferTopics = topics("Transfer");
const padded = (gas) => Math.ceil((gas * 6) / 5);

function limits(gas) {
  const withdrawal = Math.max(gas.tokenFresh, gas.tokenExisting, gas.eth);
  const tokenWithdrawal = Math.max(gas.tokenFresh, gas.tokenExisting);
  return {
    REGISTER_GAS_CEILING: padded(gas.registration),
    STEALTH_WITHDRAW_GAS_CEILING: padded(withdrawal),
    WITHDRAW_GAS: padded(tokenWithdrawal),
  };
}

async function call(rpc, block, contract, functionName, args) {
  const data = await rpc("eth_call", [
    { to: contract, data: encode(functionName, args) },
    numberToHex(block),
  ]);
  return decodeFunctionResult({ abi, functionName, data });
}

function fixturePoint(blockHash, role) {
  // Published deterministic simulation inputs. These accounts exist only inside the forked call.
  const key = createECDH("secp256k1");
  key.setPrivateKey(
    Buffer.from(keccak256(toBytes(`SA1 gas spike ${blockHash} ${role}`)).slice(2), "hex"),
  );
  const uncompressed = key.getPublicKey(undefined, "uncompressed");
  return {
    address: `0x${keccak256(uncompressed.subarray(1)).slice(-40)}`,
    publicKey: `0x${key.getPublicKey("hex", "compressed")}`,
  };
}

async function fundedHolder(rpc, head) {
  const floor = Math.max(0, head - 255);
  let span = 16;
  for (let end = head; end >= floor;) {
    const from = Math.max(floor, end - span + 1);
    let logs;
    try {
      logs = await rpc("eth_getLogs", [
        {
          address: token,
          topics: transferTopics,
          fromBlock: numberToHex(from),
          toBlock: numberToHex(end),
        },
      ]);
    } catch (error) {
      if (error.cause === "range" && end > from) {
        span = Math.max(1, Math.floor((end - from + 1) / 2));
        continue;
      }
      if (error.cause !== "range" && error.cause !== "unsupported") throw error;
      // A public holder is only a simulation input. Direct USDC transfers in recent blocks
      // can identify one even when this endpoint rejects a single-block log query.
      let owner;
      try {
        owner = await holderFromTransactions(rpc, head);
      } catch (lookupError) {
        throw Error(
          `${error.message}. Direct USDC discovery failed: ${lookupError.message}. ${holderHint}`,
        );
      }
      if (owner) return owner;
      throw Error(
        `${error.message}. No funded holder found in recent direct USDC transfers. ${holderHint}`,
      );
    }
    if (!Array.isArray(logs)) throw Error("Invalid USDC transfer log list");
    for (const log of logs.slice(-12).reverse()) {
      if (
        !/^0x0{24}[0-9a-f]{40}$/i.test(log.topics?.[2]) ||
        lower(log.address) !== lower(token) ||
        lower(log.topics[0]) !== lower(transferTopics[0]) ||
        log.removed
      )
        continue;
      const owner = `0x${log.topics[2].slice(-40)}`;
      if ((await call(rpc, head, token, "balanceOf", [owner])) >= 4n) return owner;
    }
    end = from - 1;
  }
  throw Error(holderHint);
}

const holderHint =
  "Pass a public address holding at least 4 raw units of Sepolia USDC as the argument to simulate";

async function holderFromTransactions(rpc, head) {
  const seen = new Set();
  for (let height = head; height >= Math.max(0, head - 31); height--) {
    const block = await rpc("eth_getBlockByNumber", [numberToHex(height), true]);
    if (block?.number !== numberToHex(height) || !Array.isArray(block.transactions))
      throw Error("Invalid Sepolia block during holder discovery");
    for (const tx of block.transactions) {
      if (lower(tx.to) !== lower(token)) continue;
      let decoded;
      try {
        decoded = decodeFunctionData({ abi: erc20Abi, data: tx.input });
      } catch {
        continue;
      }
      if (decoded.functionName !== "transfer" && decoded.functionName !== "transferFrom") continue;
      const [sender, recipient] =
        decoded.functionName === "transfer" ? [tx.from, decoded.args[0]] : decoded.args;
      for (const owner of [recipient, sender]) {
        if (!isAddress(owner) || seen.has(lower(owner))) continue;
        seen.add(lower(owner));
        if ((await call(rpc, head, token, "balanceOf", [owner])) >= 4n) return owner;
      }
    }
  }
}

export async function measureGas(rpc, head, suppliedHolder, { announcer, registry }) {
  if (head.timestamp < amsterdamTime)
    throw Error("Gas measurements require a post-Amsterdam snapshot");
  const holder = suppliedHolder || (await fundedHolder(rpc, head.number));
  if (!isAddress(holder) || (await call(rpc, head.number, token, "balanceOf", [holder])) < 4n)
    throw Error("Insufficient USDC balance at snapshot");
  const spend = fixturePoint(head.hash, "spending"),
    view = fixturePoint(head.hash, "viewing");
  const ephemeral = fixturePoint(head.hash, "ephemeral"),
    sender = fixturePoint(head.hash, "withdrawal");
  const recipient = fixturePoint(head.hash, "recipient").address;
  if (lower(holder) === lower(recipient) || lower(holder) === lower(sender.address))
    throw Error("Select a different holder");
  const tag = numberToHex(head.number);
  if (
    (await call(rpc, head.number, registry, "stealthMetaAddressOf", [spend.address, 1n])) !== "0x"
  )
    throw Error("Registrant already has a profile at snapshot");
  if ((await call(rpc, head.number, token, "balanceOf", [recipient])) !== 0n)
    throw Error("Fresh USDC destination already has a balance at snapshot");
  for (const address of [spend.address, sender.address, recipient]) {
    if (
      (await rpc("eth_getCode", [address, tag])) !== "0x" ||
      hexToBigInt(await rpc("eth_getTransactionCount", [address, tag])) !== 0n
    ) {
      throw Error("A simulated account already exists at snapshot");
    }
  }
  const meta = spend.publicKey + view.publicKey.slice(2);
  const metadata =
    "0x2a" + "a9059cbb" + token.slice(2).toLowerCase() + numberToHex(1n, { size: 32 }).slice(2);
  const transfer = (from, to, amount) => ({
    from,
    to: token,
    data: encode("transfer", [to, amount]),
  });
  const calls = [
    { from: spend.address, to: registry, data: encode("registerKeys", [1n, meta]) },
    transfer(holder, sender.address, 4n),
    transfer(sender.address, recipient, 1n),
    transfer(sender.address, recipient, 1n),
    { from: sender.address, to: recipient, value: "0x1" },
    {
      from: spend.address,
      to: announcer,
      data: encode("announce", [1n, sender.address, ephemeral.publicKey, metadata]),
    },
  ];
  const simulate = (transactions) =>
    rpc("eth_simulateV1", [
      {
        blockStateCalls: [
          {
            stateOverrides: {
              [spend.address]: { balance: "0xde0b6b3a7640000" },
              [sender.address]: { balance: "0xde0b6b3a7640000" },
            },
            calls: transactions,
          },
        ],
        validation: false,
        traceTransfers: false,
      },
      tag,
    ]);
  const simulated = await simulate(calls);
  const results = simulated?.[0]?.calls;
  if (!Array.isArray(results) || results.length !== calls.length)
    throw Error("Incomplete simulation results");
  const gasUsed = results.map((result, i) => {
    if (result.status !== "0x1" || !/^0x[0-9a-f]+$/i.test(result.gasUsed))
      throw Error(`Call ${i + 1} reverted or omitted gasUsed`);
    if (i >= 1 && i <= 3 && hexToBigInt(result.returnData) !== 1n)
      throw Error(`Token transfer ${i} did not succeed`);
    const gas = Number(BigInt(result.gasUsed));
    if (!Number.isSafeInteger(gas) || gas < 21000) throw Error("Invalid gasUsed in simulation");
    return gas;
  });
  const gas = {
    registration: gasUsed[0],
    tokenFresh: gasUsed[2],
    tokenExisting: gasUsed[3],
    eth: gasUsed[4],
    announce: gasUsed[5],
  };
  const proposedLimits = limits(gas);
  const capped = await simulate(
    calls.map((tx, index) => {
      if (index === 0) return { ...tx, gas: numberToHex(proposedLimits.REGISTER_GAS_CEILING) };
      if (index === 2 || index === 3)
        return { ...tx, gas: numberToHex(proposedLimits.WITHDRAW_GAS) };
      if (index === 4)
        return { ...tx, gas: numberToHex(proposedLimits.STEALTH_WITHDRAW_GAS_CEILING) };
      return tx;
    }),
  );
  const capResults = capped?.[0]?.calls;
  const ceilingReplayPassed =
    Array.isArray(capResults) &&
    capResults.length === calls.length &&
    capResults.every(
      (result, i) =>
        result.status === "0x1" && (i < 1 || i > 3 || hexToBigInt(result.returnData) === 1n),
    );
  return {
    measurement: "eth_simulateV1 execution gas on a finalized Sepolia snapshot",
    holder,
    gas,
    // Some execution clients also report the greatest pre-refund gas used during each call.
    maxUsedGas: Object.fromEntries(
      [0, 2, 3, 4, 5].map((index, i) => [
        samples[i],
        results[index].maxUsedGas === undefined
          ? null
          : Number(hexToBigInt(results[index].maxUsedGas)),
      ]),
    ),
    proposedLimits,
    ceilingReplayPassed,
    exceedsDefaultMaxGas: Object.values(proposedLimits).some((value) => value > 100000),
  };
}

async function assertEarlierEventAbsent(rpc, tx, contract, eventTopics) {
  const block = tx.blockNumber;
  const logs = await rpc("eth_getLogs", [
    { address: contract, topics: eventTopics, fromBlock: block, toBlock: block },
  ]);
  if (
    !Array.isArray(logs) ||
    logs.some((log) => BigInt(log.transactionIndex) < BigInt(tx.transactionIndex))
  ) {
    throw Error("Earlier matching event in the sample block makes the prestate ambiguous");
  }
}

async function checkSample(rpc, name, hash, head, { announcer, registry }) {
  const receipt = await rpc("eth_getTransactionReceipt", [hash]);
  const tx = await rpc("eth_getTransactionByHash", [hash]);
  if (
    !tx ||
    !receipt ||
    lower(tx.hash) !== lower(hash) ||
    lower(receipt.transactionHash) !== lower(hash) ||
    !hashPattern.test(tx.blockHash) ||
    lower(tx.blockHash) !== lower(receipt.blockHash) ||
    tx.blockNumber !== receipt.blockNumber ||
    tx.transactionIndex !== receipt.transactionIndex ||
    receipt.status !== "0x1" ||
    tx.type !== "0x2" ||
    tx.accessList?.length ||
    !isAddress(tx.from) ||
    !isAddress(tx.to)
  ) {
    throw Error(`${name}: expected a successful direct type-2 transaction with empty access list`);
  }
  const height = Number(BigInt(tx.blockNumber));
  if (!Number.isSafeInteger(height) || height < 1 || height > head.number)
    throw Error(`${name}: transaction is outside the finalized snapshot`);
  const parent = height - 1;
  const value = hexToBigInt(tx.value);
  if (name === "eth") {
    if (
      lower(tx.from) === lower(tx.to) ||
      value <= 0n ||
      tx.input !== "0x" ||
      (await rpc("eth_getCode", [tx.to, numberToHex(parent)])) !== "0x"
    )
      throw Error("Expected plain ETH transfer to EOA");
  } else {
    const decoded = decodeFunctionData({ abi, data: tx.input });
    if (value !== 0n || lower(encode(decoded.functionName, decoded.args)) !== lower(tx.input))
      throw Error(`${name}: unexpected value or calldata`);
    if (name === "registration") {
      const [scheme, meta] = decoded.args;
      if (
        lower(tx.to) !== lower(registry) ||
        decoded.functionName !== "registerKeys" ||
        scheme !== 1n ||
        !/^0x0[23][a-f0-9]{64}0[23][a-f0-9]{64}$/i.test(meta) ||
        lower(meta.slice(2, 68)) === lower(meta.slice(68))
      )
        throw Error("Expected first scheme-1 registration of a two-key meta-address");
      if ((await call(rpc, parent, registry, "stealthMetaAddressOf", [tx.from, 1n])) !== "0x")
        throw Error("Registration is not the first registration");
      await assertEarlierEventAbsent(
        rpc,
        tx,
        registry,
        topics("StealthMetaAddressSet", { registrant: tx.from, schemeId: 1n }),
      );
    } else if (name === "announce") {
      const [scheme, , eph, metadata] = decoded.args;
      if (
        lower(tx.to) !== lower(announcer) ||
        decoded.functionName !== "announce" ||
        scheme !== 1n ||
        !/^0x0[23][a-f0-9]{64}$/i.test(eph) ||
        metadata.length !== 116 ||
        metadata.slice(4, 12).toLowerCase() !== "a9059cbb" ||
        lower(metadata.slice(12, 52)) !== lower(token.slice(2)) ||
        BigInt("0x" + metadata.slice(52)) === 0n
      )
        throw Error("Expected scheme-1 announcement with USDC transfer metadata");
    } else {
      if (
        lower(tx.to) !== lower(token) ||
        decoded.functionName !== "transfer" ||
        decoded.args[1] <= 0n
      )
        throw Error("Expected Sepolia USDC transfer");
      const [recipient, amount] = decoded.args;
      const transfer = topics("Transfer", { from: tx.from, to: recipient });
      if (
        lower(recipient) === lower(tx.from) ||
        !receipt.logs?.some(
          (log) =>
            lower(log.address) === lower(token) &&
            transfer.every((v, i) => lower(v) === lower(log.topics?.[i])) &&
            lower(log.data) === numberToHex(amount, { size: 32 }),
        )
      )
        throw Error("Expected matching USDC Transfer event to another account");
      const previous = await call(rpc, parent, token, "balanceOf", [recipient]);
      if ((previous === 0n) !== (name === "tokenFresh"))
        throw Error(`${name}: recipient balance does not match the named case`);
      await assertEarlierEventAbsent(rpc, tx, token, topics("Transfer", { to: recipient }));
      await assertEarlierEventAbsent(rpc, tx, token, topics("Transfer", { from: recipient }));
    }
  }
  const canonical = await rpc("eth_getBlockByNumber", [tx.blockNumber, false]);
  if (lower(canonical?.hash) !== lower(tx.blockHash))
    throw Error(`${name}: receipt is not in the canonical chain`);
  if (Number(BigInt(canonical.timestamp)) < amsterdamTime)
    throw Error("Gas sample predates Amsterdam");
  const gasUsed = Number(BigInt(receipt.gasUsed));
  if (!Number.isSafeInteger(gasUsed) || gasUsed < 21000) throw Error("Invalid receipt gas used");
  return { hash, block: height, gasUsed };
}

export async function measureReceipts(rpc, head, hashes, contracts) {
  if (
    !hashes ||
    Object.keys(hashes).length !== samples.length ||
    samples.some((name) => !hashPattern.test(hashes[name])) ||
    new Set(Object.values(hashes).map(lower)).size !== samples.length
  )
    throw Error(
      "Expected five distinct transaction hashes keyed by registration, tokenFresh, tokenExisting, eth, announce",
    );
  const receipts = {};
  const gas = {};
  for (const name of samples) {
    receipts[name] = await checkSample(rpc, name, hashes[name], head, contracts);
    gas[name] = receipts[name].gasUsed;
  }
  return {
    measurement: "gasUsed from confirmed Sepolia receipts",
    receipts,
    proposedLimits: limits(gas),
    ceilingReplayPassed: null,
    exceedsDefaultMaxGas: Object.values(limits(gas)).some((value) => value > 100000),
  };
}

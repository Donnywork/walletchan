import assert from "node:assert/strict";
import { test } from "node:test";
import {
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  erc20Abi,
  numberToHex,
} from "viem";
import {
  announcer,
  announcementTopics,
  countVolume,
  registry,
  userRpc,
} from "../../scripts/sa1-spike.mjs";
import { measureGas, measureReceipts, token } from "../../scripts/sa1-spike-gas.mjs";

const first = 5486597,
  hash = "0x" + "12".repeat(32);
const head = { number: first + 4, hash, timestamp: 1800000000 };
const holder = "0x" + "11".repeat(20);
const contracts = { announcer, registry };
test("the runner posts JSON-RPC to the configured URL and keeps credentials out of errors", async (t) => {
  const endpoint = "https://rpc.example.invalid/test-only-credential";
  const rpc = userRpc(endpoint);
  const fetch = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(String(url), endpoint);
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "error");
    assert.deepEqual(JSON.parse(init.body), {
      id: 1,
      jsonrpc: "2.0",
      method: "eth_chainId",
      params: [],
    });
    return Response.json({ id: 1, jsonrpc: "2.0", result: "0xaa36a7" });
  });
  assert.equal(await rpc("eth_chainId", []), "0xaa36a7");
  fetch.mock.mockImplementation(async () => {
    throw new TypeError(endpoint, {
      cause: Object.assign(new Error(endpoint), { code: "ENOTFOUND" }),
    });
  });
  await assert.rejects(rpc("eth_chainId", []), {
    message: "eth_chainId could not reach the configured endpoint (DNS ENOTFOUND)",
  });
});

test("volume retries rejected ranges without gaps and counts only filtered finalized logs", async () => {
  const ranges = [];
  const rpc = async (method, [request]) => {
    if (method === "eth_getBlockByNumber")
      return { number: numberToHex(first), hash, timestamp: numberToHex(head.timestamp - 86400) };
    assert.equal(method, "eth_getLogs");
    assert.deepEqual(request.topics, announcementTopics);
    assert.equal(request.address, announcer);
    const start = Number(request.fromBlock),
      end = Number(request.toBlock);
    if (end - start > 1) throw Error("too large", { cause: "range" });
    ranges.push([start, end]);
    return [
      {
        address: announcer,
        topics: announcementTopics,
        blockHash: hash,
        blockNumber: request.fromBlock,
        logIndex: "0x0",
      },
    ];
  };
  const result = await countVolume(rpc, head, 4);
  assert.deepEqual(ranges, [
    [first, first + 1],
    [first + 2, first + 3],
    [first + 4, first + 4],
  ]);
  assert.equal(result.count, 3);
  assert.equal(result.averagePerDaySinceDeployment, 3);
  assert.equal(result.estimatedFullHistoryRequestsAt150PerPaste, 1);
});

// Exercise the HTTP transport and the no-argument simulation path used by the shell command.
function discoveryProvider(
  t,
  logResponse,
  blockResponse = () => assert.fail("unexpected block request"),
) {
  const usdcTransfer = {
    address: token,
    topics: encodeEventTopics({
      abi: erc20Abi,
      eventName: "Transfer",
      args: { from: holder, to: holder },
    }),
  };
  const endpoint = "https://rpc.invalid/private-credential";
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const { id, method, params } = JSON.parse(init.body);
    const ok = (result) => Response.json({ jsonrpc: "2.0", id, result });
    switch (method) {
      case "eth_getLogs":
        return logResponse(params[0], ok, usdcTransfer);
      case "eth_getBlockByNumber":
        return ok(blockResponse(...params));
      case "eth_getCode":
        return ok("0x");
      case "eth_getTransactionCount":
        return ok("0x0");
      case "eth_call": {
        const { to, data } = params[0];
        return ok(
          to === registry
            ? encodeAbiParameters([{ type: "bytes" }], ["0x"])
            : numberToHex(data.toLowerCase().endsWith(holder.slice(2)) ? 4n : 0n, { size: 32 }),
        );
      }
      case "eth_simulateV1":
        return ok([
          {
            calls: params[0].blockStateCalls[0].calls.map((_, i) => ({
              status: "0x1",
              gasUsed: "0xc350",
              returnData: i >= 1 && i <= 3 ? "0x01" : "0x",
            })),
          },
        ]);
      default:
        assert.fail(method);
    }
  });
  return userRpc(endpoint);
}

test("default simulation narrows a rejected 16-block USDC query and continues across empty windows", async (t) => {
  const end = head.number;
  const windows = [];
  const rpc = discoveryProvider(t, ({ fromBlock, toBlock }, ok, transfer) => {
    const range = [Number(fromBlock), Number(toBlock)];
    windows.push(range);
    if (range[1] - range[0] + 1 > 10)
      return Response.json(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Only a 10 block range is allowed for this plan" },
        },
        { status: 400 },
      );
    return ok(range[1] === end ? [] : [transfer]);
  });
  const result = await measureGas(rpc, head, undefined, contracts);
  assert.deepEqual(windows, [
    [end - 15, end],
    [end - 7, end],
    [end - 15, end - 8],
  ]);
  assert.equal(result.holder, holder);
  assert.equal(result.ceilingReplayPassed, true);
});

test("a single-block HTTP 400 falls back to direct USDC transfers through the same RPC", async (t) => {
  const widths = [],
    heights = [];
  const rpc = discoveryProvider(
    t,
    ({ fromBlock, toBlock }) => {
      widths.push(Number(toBlock) - Number(fromBlock) + 1);
      return new Response("Bad Request", { status: 400 });
    },
    (tag, full) => {
      heights.push(Number(tag));
      assert.equal(full, true);
      return {
        number: tag,
        transactions:
          Number(tag) === head.number
            ? []
            : [
                {
                  from: "0x" + "22".repeat(20),
                  to: token,
                  input: encodeFunctionData({
                    abi: erc20Abi,
                    functionName: "transfer",
                    args: [holder, 1n],
                  }),
                },
              ],
      };
    },
  );
  const result = await measureGas(rpc, head, undefined, contracts);
  assert.deepEqual(widths, [16, 8, 4, 2, 1]);
  assert.deepEqual(heights, [head.number, head.number - 1]);
  assert.equal(result.holder, holder);
  assert.equal(result.ceilingReplayPassed, true);
});

test("supplying a funded public holder skips both discovery calls", async (t) => {
  const rpc = discoveryProvider(t, () => assert.fail("unexpected log query"));
  assert.equal((await measureGas(rpc, head, holder, contracts)).ceilingReplayPassed, true);
});

test("a service that refuses both discovery methods reports the public-holder override", async (t) => {
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const { method, id } = JSON.parse(init.body);
    if (method === "eth_getLogs")
      return Response.json({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: "method not enabled" },
      });
    assert.equal(method, "eth_getBlockByNumber");
    return new Response("forbidden https://rpc.invalid/private-credential", { status: 403 });
  });
  const rpc = userRpc("https://rpc.invalid/private-credential");
  await assert.rejects(measureGas(rpc, head, undefined, contracts), (error) => {
    assert.match(
      error.message,
      /eth_getLogs.*method unavailable.*eth_getBlockByNumber.*access denied.*Pass a public address/,
    );
    assert.doesNotMatch(error.message, /private-credential/);
    return true;
  });
});

test("HTTP auth, quota and server errors stop discovery immediately without echoing credentials", async (t) => {
  for (const [status, message] of [
    [401, "access denied"],
    [403, "access denied"],
    [429, "quota limit"],
    [503, "server error"],
  ]) {
    let queries = 0;
    const rpc = discoveryProvider(t, () => {
      queries++;
      return Response.json(
        { error: { code: -32000, message: "https://rpc.invalid/private-credential block range" } },
        { status },
      );
    });
    await assert.rejects(measureGas(rpc, head, undefined, contracts), (error) => {
      assert.match(error.message, new RegExp(`HTTP ${status}.*RPC -32000.*${message}`));
      assert.doesNotMatch(error.message, /private-credential/);
      return true;
    });
    assert.equal(queries, 1);
  }
});

test("volume shrinks an RPC limit error on HTTP 200 and propagates a one-block HTTP 400", async (t) => {
  const ranges = [];
  const rpc = discoveryProvider(
    t,
    ({ fromBlock, toBlock }) => {
      const range = [Number(fromBlock), Number(toBlock)];
      ranges.push(range);
      if (range[0] === range[1])
        return new Response("unstructured failure with private-credential", { status: 400 });
      return Response.json({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32005, message: "Limit exceeded" },
      });
    },
    (tag) => ({ number: tag, hash, timestamp: numberToHex(head.timestamp - 86400) }),
  );
  await assert.rejects(countVolume(rpc, head, 50000), {
    message: `eth_getLogs failed (HTTP 400, blocks ${first}–${first}): provider rejected the log query`,
  });
  assert.deepEqual(ranges, [
    [first, first + 4],
    [first, first + 1],
    [first, first],
  ]);
});

test("fresh and already-funded transfers execute in order and computed ceilings are replayed", async () => {
  const allCalls = [];
  let balanceQuery = 0;
  const rpc = async (method, params) => {
    if (method === "eth_getCode") return "0x";
    if (method === "eth_getTransactionCount") return "0x0";
    if (method === "eth_call") {
      return params[0].to === registry
        ? encodeAbiParameters([{ type: "bytes" }], ["0x"])
        : encodeAbiParameters([{ type: "uint256" }], [balanceQuery++ === 0 ? 4n : 0n]);
    }
    assert.equal(method, "eth_simulateV1");
    const calls = params[0].blockStateCalls[0].calls;
    allCalls.push(calls);
    return [
      {
        calls: [120000, 40000, 50000, 35000, 70000, 25000].map((gas, index) => ({
          gasUsed: numberToHex(gas),
          status: "0x1",
          returnData: index >= 1 && index <= 3 ? "0x01" : "0x",
        })),
      },
    ];
  };
  const report = await measureGas(rpc, head, holder, contracts);
  assert.equal(allCalls[0][0].to, registry);
  assert.equal(allCalls[0][1].to, token);
  assert.deepEqual(allCalls[0][2], allCalls[0][3]);
  assert.equal(allCalls[0][5].to, announcer);
  assert.equal(allCalls[1][0].gas, numberToHex(144000));
  assert.equal(allCalls[1][2].gas, numberToHex(60000));
  assert.equal(allCalls[1][3].gas, numberToHex(60000));
  assert.equal(allCalls[1][4].gas, numberToHex(84000));
  assert.equal(report.proposedLimits.WITHDRAW_GAS, 60000);
  assert.equal(report.ceilingReplayPassed, true);
  assert.equal(report.exceedsDefaultMaxGas, true);
});

test("missing or duplicate samples and mismatched forks are refused before querying RPC", async () => {
  const rpc = () => assert.fail("unexpected RPC");
  await assert.rejects(measureGas(rpc, { ...head, timestamp: 0 }, holder, contracts), /Amsterdam/);
  await assert.rejects(measureReceipts(rpc, head, {}, contracts), /five distinct/);
  await assert.rejects(
    measureReceipts(
      rpc,
      head,
      { registration: hash, tokenFresh: hash, tokenExisting: hash, eth: hash, announce: hash },
      contracts,
    ),
    /five distinct/,
  );
});

test("mined reports validate the five operations, each prior token balance and matching receipt", async () => {
  const { encodeEventTopics, encodeFunctionData, parseAbi } = await import("viem");
  const abi = parseAbi([
    "function registerKeys(uint256,bytes)",
    "function announce(uint256,address,bytes,bytes)",
    "function transfer(address,uint256)",
    "event Transfer(address indexed from,address indexed to,uint256 value)",
  ]);
  const input = (functionName, args) => encodeFunctionData({ abi, functionName, args });
  const names = ["registration", "tokenFresh", "tokenExisting", "eth", "announce"];
  const id = (i) => numberToHex(BigInt(i + 1), { size: 32 });
  const hashes = Object.fromEntries(names.map((name, i) => [name, id(i)]));
  const recipient = "0x" + "57".repeat(20);
  const point = "02" + "12".repeat(32);
  const meta = "0x" + point + "03" + "23".repeat(32);
  const metadata = "0x2aa9059cbb" + token.slice(2) + numberToHex(20n, { size: 32 }).slice(2);
  const rows = names.map((name, i) => {
    const to = [registry, token, token, recipient, announcer][i];
    const payload = [
      input("registerKeys", [1n, meta]),
      input("transfer", [recipient, 20n]),
      input("transfer", [recipient, 20n]),
      "0x",
      input("announce", [1n, recipient, "0x" + point, metadata]),
    ][i];
    const tx = {
      hash: id(i),
      blockHash: hash,
      blockNumber: numberToHex(first + i),
      transactionIndex: "0x0",
      type: "0x2",
      from: holder,
      to,
      value: name === "eth" ? "0x1" : "0x0",
      input: payload,
      accessList: [],
    };
    const receipt = {
      transactionHash: tx.hash,
      blockHash: hash,
      blockNumber: tx.blockNumber,
      transactionIndex: "0x0",
      status: "0x1",
      gasUsed: numberToHex(40000 + i),
      logs: [
        {
          address: token,
          topics: encodeEventTopics({
            abi,
            eventName: "Transfer",
            args: { from: holder, to: recipient },
          }),
          data: numberToHex(20n, { size: 32 }),
        },
      ],
    };
    return { tx, receipt };
  });
  const rpc = async (method, [arg, tag]) => {
    if (method === "eth_getTransactionReceipt")
      return rows.find((row) => row.tx.hash === arg).receipt;
    if (method === "eth_getTransactionByHash") return rows.find((row) => row.tx.hash === arg).tx;
    if (method === "eth_getCode") return "0x";
    if (method === "eth_getLogs") return [];
    if (method === "eth_getBlockByNumber") return { hash, timestamp: numberToHex(head.timestamp) };
    if (method === "eth_call")
      return arg.to === registry
        ? encodeAbiParameters([{ type: "bytes" }], ["0x"])
        : encodeAbiParameters([{ type: "uint256" }], [Number(tag) === first ? 0n : 20n]);
    assert.fail(method);
  };
  const report = await measureReceipts(rpc, head, hashes, contracts);
  assert.equal(report.receipts.tokenFresh.gasUsed, 40001);
  assert.equal(report.proposedLimits.WITHDRAW_GAS, Math.ceil(40002 * 1.2));
  rows[1].receipt.logs = [];
  await assert.rejects(measureReceipts(rpc, head, hashes, contracts), /matching USDC Transfer/);
});

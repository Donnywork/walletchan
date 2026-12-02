import assert from "node:assert/strict";
import test from "node:test";
import { encodeFunctionData } from "viem";
import { ANNOUNCER, announcerAbi } from "../../src/chrome/stealth/deployment";
import { applyFormat } from "../../src/lib/clearSigning/applyFormat";
import { getBuiltinCalldataDescriptor } from "../../src/lib/clearSigning/builtinDescriptors";
import { decodeCalldataForDescriptor } from "../../src/lib/clearSigning/decodeForDescriptor";

test("only the Sepolia announcer receives a local payment announcement summary", () => {
  const address = "0x1111111111111111111111111111111111111111";
  const calldata = encodeFunctionData({
    abi: announcerAbi,
    functionName: "announce",
    args: [1n, address, "0x02", "0x33"],
  });
  const descriptor = getBuiltinCalldataDescriptor(11155111, ANNOUNCER, calldata);
  assert(descriptor?.display?.formats);
  assert.equal(getBuiltinCalldataDescriptor(1, ANNOUNCER, calldata), null);
  assert.equal(getBuiltinCalldataDescriptor(11155111, address, calldata), null);
  assert.equal(getBuiltinCalldataDescriptor(11155111, ANNOUNCER, "0xdeadbeef"), null);
  const [[key, format]] = Object.entries(descriptor.display.formats);
  assert.equal(format.intent, "Publish stealth payment announcement");
  const data = decodeCalldataForDescriptor(key, calldata);
  assert.equal(data?.stealthAddress, address);
  const rows = applyFormat(format, { chainId: 11155111, data }, descriptor);
  assert.deepEqual(rows.find((r) => r.label === "One-time address")?.values[0], {
    kind: "raw",
    text: address,
  });
});

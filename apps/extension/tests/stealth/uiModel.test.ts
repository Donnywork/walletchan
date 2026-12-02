import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFees } from "../../src/components/Stealth/sendModel";
import {
  assetLabel,
  customAsset,
  DEPLOY_BLOCK,
  displayAmount,
  parseBlock,
  rawAmount,
  USDC,
} from "../../src/components/Stealth/model";

const custom = "0x1111111111111111111111111111111111111111";
test("stealth amount entry uses explicit token units and preserves the amount shown for review", () => {
  assert.equal(rawAmount("0.000001", USDC), "1");
  assert.equal(rawAmount("0.000000000000000001", "eth"), "1");
  assert.equal(displayAmount("12000000", USDC), "12 USDC");
  assert.equal(rawAmount("100", custom), "100");
  assert.equal(assetLabel(custom), "raw units");
  assert.equal(customAsset(custom), custom);
  for (const value of ["1.001", "-1", "1e3", "0", "  ", (1n << 256n).toString()]) {
    assert.throws(() => rawAmount(value, custom));
  }
  assert.throws(() => rawAmount("0.0000001", USDC));
  assert.throws(() => customAsset("0x" + "00".repeat(20)));
});
test("scan form validates block numbers without silently replacing the user's choice", () => {
  assert.equal(parseBlock(String(DEPLOY_BLOCK)), DEPLOY_BLOCK);
  for (const value of ["", "-1", "NaN", "1.1", String(DEPLOY_BLOCK - 1), "9007199254740992"])
    assert.throws(() => parseBlock(value));
});

test("custom fee review converts gwei caps exactly to raw wei before preparation", () => {
  assert.deepEqual(parseFees("fast", "", ""), { gasTier: "fast" });
  assert.deepEqual(parseFees("custom", "2.000000001", "0"), {
    gasTier: "custom",
    maxFeePerGas: "2000000001",
    maxPriorityFeePerGas: "0",
  });
  for (const [max, tip] of [
    ["0", "0"],
    ["1", "2"],
    ["1e2", "1"],
    ["-1", "0"],
    ["1.0000000001", "0"],
    ["1", "0.0000000001"],
  ]) {
    assert.equal(parseFees("custom", max, tip), null);
  }
});

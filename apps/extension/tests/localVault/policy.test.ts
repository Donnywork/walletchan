import assert from "node:assert/strict";
import test from "node:test";
import { validLocalVaultGasLimit, localVaultUnsupportedReason } from "../../src/chrome/localVault/policy";
import { normalizeDappTransaction } from "../../src/chrome/provider/dappTransaction";

test("the vault sees calldata supplied through the input alias", () => {
  const from = "0x0000000000000000000000000000000000000001";
  const to = "0x0000000000000000000000000000000000000002";
  const plain = { from, to, value: "0x1", chainId: 11155111 };
  const parsed = normalizeDappTransaction({ ...plain, input: "0x1234" });
  assert.ok(parsed.valid);
  assert.match(localVaultUnsupportedReason({ tx: { ...plain, data: parsed.tx.data } })!, /contract calls/);
  assert.match(localVaultUnsupportedReason({ tx: { ...plain, gasPrice: "0x1" } })!, /Legacy/);
});

test("the fee editor and prepare handler require a decimal gas limit the vault can review", () => {
  for (const gas of ["21000", "248869", "18446744073709551615"]) assert.ok(validLocalVaultGasLimit(gas));
  for (const gas of ["0", "20999", "2.1e4", "0x5208", "18446744073709551616", ["21000"]]) {
    assert.equal(validLocalVaultGasLimit(gas), false);
  }
});

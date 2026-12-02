import assert from "node:assert/strict";
import test from "node:test";
import vectors from "./sdk_vectors.json";
import { parseMetaAddress, buildStealthPayment } from "../../src/chrome/stealth/sdk";
import { PINNED_TOKEN } from "../../src/chrome/stealth/deployment";

const keys = vectors.vectors[0].metaAddress;
test("meta-address accepts two different compressed curve points and a chain prefix", () => {
  assert.equal(parseMetaAddress("st:sepolia:" + keys),keys);
  for (const input of [keys, "st:eth:"+keys.slice(2), "st:eth:"+keys.slice(0,68),
    "st:eth:"+keys.slice(0,68)+keys.slice(2,68), "st:eth:0x02"+"ff".repeat(32)+keys.slice(68)]) {
    assert.throws(()=>parseMetaAddress(input));
  }
});
test("real SDK creates a fresh address per payment and encodes the ERC-20 contract and amount", () => {
  const a=buildStealthPayment("st:eth:"+keys,PINNED_TOKEN.address,100n);
  const b=buildStealthPayment("st:eth:"+keys,null,200n);
  assert.notEqual(a.stealthAddress,b.stealthAddress);
  assert.match(a.ephemeralPublicKey,/^0x0[23][0-9a-f]{64}$/);
  assert.equal(a.metadata.slice(4).toLowerCase(), "a9059cbb"+PINNED_TOKEN.address.slice(2).toLowerCase()+"64".padStart(64,"0"));
  assert.equal(b.metadata.slice(4,52).toLowerCase(),"ee".repeat(24)); // ERC-5564 native ETH marker
});

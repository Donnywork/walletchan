import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { sdkVectors } from "../../scripts/stealth-sdk-vectors";

test("checked-in Go interoperability vectors reproduce against the pinned SDK", () => {
  const frozen = JSON.parse(readFileSync(new URL("./sdk_vectors.json", import.meta.url), "utf8"));
  assert.deepEqual(sdkVectors(), frozen);
});

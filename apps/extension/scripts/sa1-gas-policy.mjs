// Regenerate the build-time limits in the two sibling SA1 checkouts from a reviewed spike report.
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { amsterdamTime } from "./sa1-spike-gas.mjs";

const pins = {
  announcer: "0x80ed491c57edc6d92b5a85cc7db2dfeb40bbab52476b5b09b9b21c5c907b77c4",
  registry: "0x6d369f3703602b1af1b4d58aa6316d715a69f871b93a2ea126dbd1e4a58c4348",
};
const operations = ["registration", "tokenFresh", "tokenExisting", "eth", "announce"];
export function readMeasuredLimits(report) {
  if (
    report?.chainId !== 11155111 ||
    !Number.isSafeInteger(report.snapshot?.number) ||
    report.snapshot.number < 5538412 ||
    !/^0x[0-9a-f]{64}$/.test(report.snapshot.hash) ||
    !Number.isSafeInteger(report.snapshot.timestamp) ||
    report.snapshot.timestamp < amsterdamTime ||
    Object.entries(pins).some(([name, hash]) => report.codeHashes?.[name] !== hash)
  ) {
    throw Error("Expected a finalized Sepolia report with the canonical contract hashes");
  }
  const simulation =
    report.measurement === "eth_simulateV1 execution gas on a finalized Sepolia snapshot";
  const mined = report.measurement === "gasUsed from confirmed Sepolia receipts";
  if ((!simulation && !mined) || (simulation && report.ceilingReplayPassed !== true)) {
    throw Error("Expected successful capped simulation or verified receipt evidence");
  }
  const gas = {};
  const receipts = new Set();
  for (const operation of operations) {
    const receipt = report.receipts?.[operation];
    if (
      mined &&
      (!/^0x[0-9a-f]{64}$/i.test(receipt?.hash) ||
        receipts.has(receipt.hash.toLowerCase()) ||
        !Number.isSafeInteger(receipt.block) ||
        receipt.block < 5538412 ||
        receipt.block > report.snapshot.number)
    ) {
      throw Error(`Invalid mined receipt for ${operation}`);
    }
    if (mined) receipts.add(receipt.hash.toLowerCase());
    const value = simulation ? report.gas?.[operation] : receipt.gasUsed;
    if (!Number.isSafeInteger(value) || value < 21000 || value > Number.MAX_SAFE_INTEGER / 6) {
      throw Error(`Invalid gas measurement for ${operation}`);
    }
    gas[operation] = value;
  }
  const headroom = (value) => Math.ceil((value * 6) / 5);
  const tokenWithdrawal = Math.max(gas.tokenFresh, gas.tokenExisting);
  const expected = {
    REGISTER_GAS_CEILING: headroom(gas.registration),
    STEALTH_WITHDRAW_GAS_CEILING: headroom(Math.max(tokenWithdrawal, gas.eth)),
    WITHDRAW_GAS: headroom(tokenWithdrawal),
  };
  if (Object.entries(expected).some(([name, value]) => report.proposedLimits?.[name] !== value)) {
    throw Error("Report limits differ from the five measured gas values");
  }
  return expected;
}

async function main([file, mode, ...extra]) {
  if (!file || (mode !== undefined && mode !== "--write") || extra.length) {
    throw Error("Usage: node apps/extension/scripts/sa1-gas-policy.mjs REPORT.json [--write]");
  }
  const report = JSON.parse(await readFile(file, "utf8"));
  const limits = readMeasuredLimits(report);
  console.log(JSON.stringify(limits, null, 2));
  if (!mode) return;
  const workspace = fileURLToPath(new URL("../../../../", import.meta.url));
  const go = resolve(workspace, "localvault/internal/signer/gas_policy.go");
  const ts = resolve(workspace, "walletchan/apps/extension/src/chrome/stealth/gasPolicy.ts");
  const provenance = `// SA1 Sepolia block ${report.snapshot.number} (${report.snapshot.hash}), ${report.measurement}.\n`;
  const goCode =
    "package signer\n\n" +
    provenance +
    `const registerGasCeiling uint64 = ${limits.REGISTER_GAS_CEILING}\nconst stealthWithdrawGasCeiling uint64 = ${limits.STEALTH_WITHDRAW_GAS_CEILING}\n`;
  const tsCode =
    provenance +
    Object.entries(limits)
      .map(([name, value]) => `export const ${name}: bigint = ${value}n;\n`)
      .join("");
  // Stage on each destination filesystem. The shared staging directory serializes two policy installers.
  const goStage = join(dirname(go), ".sa1-policy-install");
  await mkdir(goStage, { mode: 0o700 }).catch((error) => {
    if (error.code !== "EEXIST") throw error;
    throw Error(
      `Another policy installation owns ${goStage}. If that process was interrupted, remove its staging directory and rerun with the same report.`,
    );
  });
  let tsStage;
  try {
    const [oldGo, oldTs] = await Promise.all([stat(go), stat(ts)]);
    if (!oldGo.isFile() || !oldTs.isFile())
      throw Error("Expected both generated policy source files");
    tsStage = await mkdtemp(join(dirname(ts), ".sa1-policy-"));
    await copyFile(go, join(goStage, "original"));
    await writeFile(join(goStage, "next"), goCode, { mode: oldGo.mode & 0o777 });
    await writeFile(join(tsStage, "next"), tsCode, { mode: oldTs.mode & 0o777 });
    await rename(join(goStage, "next"), go);
    try {
      await rename(join(tsStage, "next"), ts);
    } catch (error) {
      await rename(join(goStage, "original"), go);
      throw error;
    }
  } finally {
    try {
      if (tsStage) await rm(tsStage, { recursive: true, force: true });
    } finally {
      await rm(goStage, { recursive: true, force: true });
    }
  }
}

if (
  import.meta.main ??
  (process.argv[1] &&
    existsSync(process.argv[1]) &&
    import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

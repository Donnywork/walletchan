import { keccak256, parseAbi, type Address, type Hex } from "viem";
import type { StealthClient } from "./rpc";

export const ANNOUNCER = "0x55649E01B5Df198D18D95b5cc5051630cfD45564";
export const REGISTRY = "0x6538E6bf4B0eBd30A8Ea093027Ac2422ce5d6538";
export const ANNOUNCER_START_BLOCK = 5_486_597;
export const PINNED_TOKEN = { address: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", symbol: "USDC", decimals: 6 } as const;
export const registryAbi = parseAbi([
  "function registerKeys(uint256 schemeId, bytes stealthMetaAddress)",
  "function stealthMetaAddressOf(address registrant, uint256 schemeId) view returns (bytes)",
]);
export const announcerAbi = parseAbi([
  "function announce(uint256 schemeId, address stealthAddress, bytes ephemeralPubKey, bytes metadata)",
  "event Announcement(uint256 indexed schemeId, address indexed stealthAddress, address indexed caller, bytes ephemeralPubKey, bytes metadata)",
]);

// Keccak of the Sourcify-verified, deployed Sepolia runtime, including registry immutables.
const deployments: readonly [Address, Hex][] = [
  [ANNOUNCER, "0x80ed491c57edc6d92b5a85cc7db2dfeb40bbab52476b5b09b9b21c5c907b77c4"],
  [REGISTRY, "0x6d369f3703602b1af1b4d58aa6316d715a69f871b93a2ea126dbd1e4a58c4348"],
];

export async function assertStealthDeployments(client: Pick<StealthClient, "getChainId" | "getCode">) {
  if (await client.getChainId() !== 11155111) throw new Error("Stealth requires Ethereum Sepolia");
  await Promise.all(deployments.map(async ([address, expected]) => {
    const code = await client.getCode({ address });
    if (!code || keccak256(code) !== expected) throw new Error(`Unexpected Sepolia contract at ${address}`);
  }));
}

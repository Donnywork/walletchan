import { getAddress, isAddress, type Address } from "viem";
import { normalize } from "viem/ens";
import { REGISTRY, registryAbi, assertStealthDeployments } from "./deployment";
import { parseMetaAddress } from "./sdk";
import type { StealthClient } from "./rpc";

export async function lookupRecipient(client: StealthClient, input: string) {
  if (input.startsWith("st:")) return `st:eth:${parseMetaAddress(input)}`;
  const registered = await lookupRegistration(client, input);
  if (!registered) throw new Error("Recipient has no registered Sepolia stealth meta-address");
  return registered;
}

export async function lookupRegistration(client: StealthClient, input: string) {
  await assertStealthDeployments(client);
  const owner: Address | null = isAddress(input)
    ? getAddress(input)
    : await client.getEnsAddress({ name: normalize(input) });
  if (!owner) throw new Error("No Sepolia address for this name");
  const keys = await client.readContract({
    address: REGISTRY, abi: registryAbi, functionName: "stealthMetaAddressOf", args: [owner, 1n],
  });
  if (keys === "0x") return null;
  return `st:eth:${parseMetaAddress(`st:eth:${keys}`)}`;
}

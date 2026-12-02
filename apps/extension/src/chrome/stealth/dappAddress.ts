import { getAccounts, getAccountById, addLocalVaultAccount } from "../accountStorage";
import { getAuthCeremonyEpoch } from "../authTransition";
import { WALLET_SECRET_OPERATION_LOCK_KEY, withStorageLock } from "../storageLock";
import type { LocalVaultAccount } from "../types";
import { readStealthState } from "./repository";
import type { StealthSession } from "./session";

export async function matchedDappAddress(account: LocalVaultAccount) {
  const parent = account.stealthParentId && (await getAccountById(account.stealthParentId));
  if (!parent || parent.type !== "localVault" || parent.stealthParentId)
    throw new Error("The owning LocalVault account is unavailable");
  const { matches } = await readStealthState();
  const match = matches.find(
    (m) =>
      m.account.toLowerCase() === parent.address.toLowerCase() &&
      m.stealthAddress.toLowerCase() === account.address.toLowerCase(),
  );
  if (!match) throw new Error("Scan this address with its owning vault first");
  return match;
}
export async function enableAddressForDapps(session: StealthSession, address: unknown) {
  if (session.account.type !== "localVault" || session.account.stealthParentId || typeof address !== "string")
    throw new Error("Select the owning LocalVault account");
  const epoch = getAuthCeremonyEpoch();
  await withStorageLock(WALLET_SECRET_OPERATION_LOCK_KEY, async () => {
    const state = await session.current();
    const match = state.matches.find(
      (m) =>
        m.account.toLowerCase() === session.address.toLowerCase() &&
        m.stealthAddress.toLowerCase() === address.toLowerCase(),
    );
    if (!match) throw new Error("Unknown stealth address");
    const existing = (await getAccounts()).find((a) => a.address.toLowerCase() === address.toLowerCase());
    if (existing?.type === "localVault" && existing.stealthParentId === session.account.id) return;
    session.auth.assertCurrent();
    await addLocalVaultAccount(
      match.stealthAddress,
      "Stealth " + address.slice(-6),
      epoch,
      session.account.id,
    );
  });
  void chrome.runtime.sendMessage({ type: "accountsUpdated" }).catch(() => undefined);
}

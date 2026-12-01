import { assertLocalAccountEffectBinding } from "../accounts/localEffectBoundary";
import { handleUnlockWallet } from "../authHandlers";
import { getAuthCeremonyEpoch } from "../authTransition";
import { assertCurrentMasterAuthorization } from "../masterAuthorization";
import {
  capturePendingRequestAuthorizationCommitSnapshot,
  validatePendingRequestAuthorization,
} from "../requests/pendingRequestLifecycle";
import type { PendingTxRequest } from "../requests/pendingTxStorage";
import { getCurrentSessionId, getPasswordType, resolvePasswordType } from "../sessionCache";
import type { LocalVaultAccount } from "../types";

/** Restore once on entry. Rechecks during this operation must never unlock again. */
export async function captureLocalVaultSession() {
  const passwordType = getPasswordType() ?? await resolvePasswordType(handleUnlockWallet);
  if (passwordType !== "master") {
    throw new Error("Unlock WalletChan with the master credential to use LocalVault");
  }
  // Successful restoration after worker suspension establishes a fresh epoch
  // but restores the original session ID.
  const epoch = getAuthCeremonyEpoch();
  const sessionId = getCurrentSessionId();
  const assertCurrent = () => {
    assertCurrentMasterAuthorization(epoch);
    if (getCurrentSessionId() !== sessionId) throw new Error("Wallet session changed");
  };
  assertCurrent();
  // Some in-memory-only sessions have no persisted ID. Their envelopes
  // remain usable within this worker's authentication generation.
  return { binding: sessionId ?? epoch, assertCurrent };
}

export async function captureLocalVaultAuthority(
  pending: PendingTxRequest,
  account: LocalVaultAccount,
  assertSession: () => void,
) {
  const transport = await capturePendingRequestAuthorizationCommitSnapshot(pending);
  const assertCurrent = () => {
    assertSession();
    if (!transport.isCurrent()) throw new Error("The site's WalletChan connection changed");
  };
  return {
    assertCurrent,
    async revalidate() {
      await assertLocalAccountEffectBinding(account);
      const authorization = await validatePendingRequestAuthorization("transaction", pending);
      if (!authorization.authorized) throw new Error(authorization.error);
      assertCurrent();
    },
  };
}

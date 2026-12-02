import { assertSecureRpcConfigurationUrl } from "../network/rpcClient";
import { assertStealthDeployments } from "./deployment";
import { lookupRecipient, lookupRegistration } from "./registry";
import { validBlock } from "./repository";
import { createStealthClient, stealthReadFailure } from "./rpc";
import { scanAction } from "./scanActions";
import { sendAction } from "./sendActions";
import { openStealthSession, walletStateView, type StealthSession } from "./session";
import { vaultAction } from "./vaultActions";

async function configure(s: StealthSession, m: Record<string, unknown>) {
  if (typeof m.enabled !== "boolean")
    throw new Error("Choose whether to enable the Stealth network");
  if (m.startBlock != null && !validBlock(m.startBlock)) throw new Error("Invalid start block");
  const enabled = m.enabled;
  const rpcUrl = enabled ? assertSecureRpcConfigurationUrl(m.rpcUrl).href : s.state.rpcUrl;
  const start = typeof m.startBlock === "number" ? m.startBlock : s.state.startBlock;
  const networkId = crypto.randomUUID();
  // A submitted Enable action authorizes its explicit validation calls. A concurrent
  // settings change revokes the probe before it can install an obsolete configuration.
  if (enabled) {
    const proposed = { enabled, rpcUrl };
    const client = createStealthClient(
      proposed,
      async () => {
        await s.current();
        return proposed;
      },
      s.auth.assertCurrent,
    );
    await assertStealthDeployments(client);
  }
  await s.update((next) => {
    if (enabled && start !== next.startBlock) {
      next.startBlock = start;
      next.checkpoint = null;
      next.cursor = null;
      next.pendingScan = null;
    }
    next.enabled = enabled;
    next.rpcUrl = rpcUrl;
    next.networkId = networkId;
    next.vaultDrafts = next.vaultDrafts.filter((d) => d.uncertainHash);
  });
  return walletStateView(await openStealthSession(s.account.id));
}

export async function handleStealthWallet(message: Record<string, unknown>) {
  const session = await openStealthSession(message.accountId);
  switch (message.action) {
    case "state":
      return walletStateView(session);
    case "configure":
      return configure(session, message).catch(describeReadFailure);
    case "registration":
      if (session.account.type !== "localVault" || session.account.stealthParentId)
        throw new Error("Select the owning LocalVault account");
      return lookupRegistration(session.client(), session.address).catch(describeReadFailure);
    case "lookup":
      if (typeof message.recipient !== "string") throw new Error("Enter a recipient");
      return { metaAddress: await lookupRecipient(session.client(), message.recipient.trim()) };
    case "addressHistory":
      return (await import("./addressHistory")).addressHistory(session,message);
    case "enableAddressForDapps":
      return (await import("./dappAddress")).enableAddressForDapps(session,message.stealthAddress);
    case "prepareDappMessage":
    case "submitDappMessage":
      return (await import("./dappMessage")).dappMessage(session,message);
    case "register":
    case "quoteSwap":
    case "swap":
    case "approve":
    case "withdraw":
    case "submitVault":
    case "checkReceipt":
    case "cancelVault":
      return vaultAction(session, message).catch(describeReadFailure);
    case "scan":
    case "finishScan":
    case "rescan":
    case "refresh":
      return scanAction(session, message).catch(describeReadFailure);
    case "sendFunds":
      return sendAction(session, message).catch(describeReadFailure);
    case "prepareSend":
    case "reviseSend":
    case "confirmSend":
    case "resumeSend":
    case "pollSend":
    case "cancelSend":
    case "dismissSend":
      return sendAction(session, message);
    default:
      throw new Error("Unknown Stealth wallet action");
  }
}

function describeReadFailure(error: unknown): never {
  const failure = stealthReadFailure(error);
  if (failure) throw new Error(failure.message);
  throw error;
}

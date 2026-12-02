import { Button, Text } from "@chakra-ui/react";
import { useState } from "react";
import { getAccountById } from "@/chrome/accounts/repository";
import type { LocalVaultAccount } from "@/chrome/types";
import { StealthDialog } from "./StealthDialog";

export function LocalVaultReceiveButton({ account }: { account: LocalVaultAccount }) {
  const [owner, setOwner] = useState<LocalVaultAccount | null>(null);
  const [error, setError] = useState("");
  const open = async () => {
    if (!account.stealthParentId) {
      setOwner(account);
      return;
    }
    try {
      const parent = await getAccountById(account.stealthParentId);
      if (parent?.type !== "localVault") throw new Error("Owning account unavailable");
      setOwner(parent);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open address");
    }
  };
  return (
    <>
      <Button size="sm" variant="outline" alignSelf="flex-start" onClick={() => void open()}>
        {account.stealthParentId ? "Open stealth address" : "Receive stealth payments"}
      </Button>
      {error && <Text role="alert">{error}</Text>}
      {owner && (
        <StealthDialog
          key={account.id}
          account={owner}
          initialAddress={account.stealthParentId ? account.address : undefined}
          ownAddresses={[account.address]}
          onClose={() => setOwner(null)}
        />
      )}
    </>
  );
}

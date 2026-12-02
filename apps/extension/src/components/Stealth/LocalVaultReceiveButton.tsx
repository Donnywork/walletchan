import { Button, Text } from "@chakra-ui/react";
import { lazy, Suspense, useState } from "react";
import type { LocalVaultAccount } from "@/chrome/types";

const StealthDialog = lazy(() => import("./StealthDialog").then((m) => ({ default: m.StealthDialog })));

export function LocalVaultReceiveButton({ account }: { account: LocalVaultAccount }) {
  const [owner, setOwner] = useState<LocalVaultAccount | null>(null);
  const [error, setError] = useState("");
  const open = async () => {
    if (!account.stealthParentId) {
      setOwner(account);
      return;
    }
    try {
      const { getAccountById } = await import("@/chrome/accounts/repository");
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
        <Suspense fallback={null}>
          <StealthDialog
            key={account.id}
            account={owner}
            initialAddress={account.stealthParentId ? account.address : undefined}
            ownAddresses={[account.address]}
            onClose={() => setOwner(null)}
          />
        </Suspense>
      )}
    </>
  );
}

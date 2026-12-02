import { Button } from "@chakra-ui/react";
import { useEffect, useState } from "react";
import { isRegistryRecipient } from "./sendModel";

export function RegistryOffer({
  accountId,
  recipient,
  chainId,
  open,
}: {
  accountId: string;
  recipient: string;
  chainId: number;
  open(value: string): void;
}) {
  const [registeredInput, setRegisteredInput] = useState<string | null>(null);
  const text = recipient.trim();
  useEffect(() => {
    setRegisteredInput(null);
    if (chainId !== 11155111 || !isRegistryRecipient(text)) return;
    let current = true;
    // The background checks the live switch before resolving a name or reading
    // the registry. A missing entry and a disabled network are ordinary Send states.
    const timer = setTimeout(() => {
      chrome.runtime.sendMessage(
        { type: "stealthWallet", accountId, action: "lookup", recipient: text },
        (result) => {
          if (
            chrome.runtime.lastError ||
            !current ||
            !result?.success ||
            typeof result.data?.metaAddress !== "string"
          )
            return;
          setRegisteredInput(text);
        },
      );
    }, 550);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [accountId, chainId, text]);
  return registeredInput === text ? (
    <Button alignSelf="flex-start" mt={2} size="sm" variant="outline" onClick={() => open(text)}>
      Send privately to this recipient
    </Button>
  ) : null;
}

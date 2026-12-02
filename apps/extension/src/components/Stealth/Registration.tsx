import { Button, FormControl, FormLabel, HStack, Input, Text, useClipboard, VStack } from "@chakra-ui/react";
import { CheckIcon, CopyIcon } from "@chakra-ui/icons";
import { useEffect, useState } from "react";
import { RegistryLink } from "./Explorer";
import type { Wallet, WalletState } from "./useStealthWallet";

function RegisteredAddress({ value }: { value: string }) {
  const { onCopy, hasCopied } = useClipboard(value);
  return (
    <Button
      aria-label={hasCopied ? "Meta-address copied" : "Copy registered meta-address"}
      onClick={onCopy}
      variant="outline"
      h="auto"
      py={3}
      px={3}
      gap={3}
      whiteSpace="normal"
      textAlign="start"
    >
      <Text
        as="span"
        flex={1}
        minW={0}
        overflowWrap="anywhere"
        fontFamily="mono"
        fontWeight="normal"
        fontSize="sm"
      >
        {value}
      </Text>
      {hasCopied ? <CheckIcon color="accent.highlight" /> : <CopyIcon color="fg.secondary" />}
    </Button>
  );
}

type RegistryState = "loading" | "failed" | { metaAddress: string | null };

export function Registration({
  wallet,
  state,
  onPrepared,
}: {
  wallet: Wallet;
  state: WalletState;
  onPrepared(): void;
}) {
  const { call } = wallet;
  const [registration, setRegistration] = useState<RegistryState>("loading");
  const [attempt, setAttempt] = useState(0);
  const [meta, setMeta] = useState("");
  useEffect(() => {
    if (!state.enabled) return;
    let active = true;
    call<string | null>("registration").then(
      (metaAddress) => {
        if (active) setRegistration({ metaAddress });
      },
      () => {
        if (active) setRegistration("failed");
      },
    );
    return () => {
      active = false;
    };
  }, [call, state.enabled, attempt]);

  let status = "Checking registration…";
  if (!state.enabled) status = "Enable the Sepolia RPC to check registration.";
  else if (registration === "failed") status = "Couldn’t check registration";
  else if (typeof registration === "object")
    status = registration.metaAddress ? "Registered" : "Unregistered";

  return (
    <VStack align="stretch" spacing={3}>
      <HStack justify="space-between" align="baseline" flexWrap="wrap">
        <Text role="status" fontWeight="600">
          {status}
        </Text>
        <RegistryLink />
      </HStack>
      {state.enabled && registration === "failed" && (
        <Button
          variant="outline"
          onClick={() => {
            setRegistration("loading");
            setAttempt((n) => n + 1);
          }}
        >
          Retry
        </Button>
      )}
      {state.enabled && typeof registration === "object" && registration.metaAddress && (
        <>
          <Text fontSize="sm" color="fg.secondary">
            Share your meta-address to receive stealth payments on Sepolia.
          </Text>
          <RegisteredAddress value={registration.metaAddress} />
        </>
      )}
      {state.enabled && typeof registration === "object" && registration.metaAddress === null && (
        <>
          <FormControl>
            <FormLabel>LocalVault meta-address</FormLabel>
            <Input
              value={meta}
              onChange={(e) => setMeta(e.target.value)}
              placeholder="st:eth:0x…"
              spellCheck={false}
            />
            <Text fontSize="xs" mt={1} color="fg.secondary">
              In LocalVault, choose stealth → show. Choose init first if this account has no profile.
            </Text>
          </FormControl>
          <Button
            variant="brand"
            isDisabled={wallet.busy || !!state.pendingVault || !meta.trim()}
            onClick={() =>
              void wallet.run(async () => {
                await call("register", { metaAddress: meta.trim() });
                setMeta("");
                onPrepared();
              })
            }
          >
            Prepare registration
          </Button>
        </>
      )}
    </VStack>
  );
}

import { ViewIcon, ViewOffIcon } from "@chakra-ui/icons";
import {
  Badge,
  Box,
  Button,
  FormControl,
  FormErrorMessage,
  FormLabel,
  HStack,
  IconButton,
  Input,
  InputGroup,
  InputRightElement,
  Text,
  VStack,
} from "@chakra-ui/react";
import { useState } from "react";
import ChainIcon from "@/components/ChainIcon";
import { useThemedToast } from "@/hooks/useThemedToast";
import type { Wallet, WalletState } from "./useStealthWallet";

export function Network({ wallet, state }: { wallet: Wallet; state: WalletState }) {
  const [url, setUrl] = useState(state.rpcUrl);
  const [visible, setVisible] = useState(true);
  const [issue, setIssue] = useState("");
  const [saving, setSaving] = useState(false);
  const toast = useThemedToast();

  const submit = (enabled: boolean) =>
    wallet.run(async () => {
      setIssue("");
      setSaving(enabled);
      try {
        await wallet.call("configure", { enabled, rpcUrl: enabled ? url.trim() : state.rpcUrl });
        toast({
          title: enabled ? "Sepolia endpoint saved" : "Stealth network turned off",
          status: "success",
        });
      } catch (error) {
        setIssue(error instanceof Error ? error.message : "Could not update the Stealth network.");
      } finally {
        setSaving(false);
      }
    });

  return (
    <VStack align="stretch" spacing={3}>
      <VStack
        as="form"
        noValidate
        align="stretch"
        spacing={4}
        p={4}
        bg="surface.raised"
        borderWidth="1px"
        borderColor="border.subtle"
        borderRadius="lg"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(true);
        }}
      >
        <HStack justify="space-between">
          <HStack spacing={3}>
            <ChainIcon chainId={11155111} chainName="Sepolia" size="32px" withChip />
            <Text fontSize="md" fontWeight="600">
              Ethereum Sepolia
            </Text>
          </HStack>
          <Badge variant="subtle">{state.enabled ? "Enabled" : "Off"}</Badge>
        </HStack>
        <Box borderTopWidth="1px" borderColor="border.subtle" pt={4}>
          <FormControl isInvalid={!!issue}>
            <FormLabel fontSize="sm">Sepolia RPC URL</FormLabel>
            <InputGroup>
              <Input
                type={visible ? "url" : "password"}
                inputMode="url"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                fontFamily="mono"
                fontSize="sm"
                pr={12}
                value={url}
                placeholder="https://…"
                isDisabled={wallet.busy}
                onChange={(event) => {
                  setUrl(event.target.value);
                  setIssue("");
                }}
              />
              <InputRightElement w={11}>
                <IconButton
                  type="button"
                  aria-label={visible ? "Hide RPC URL" : "Show RPC URL"}
                  title={visible ? "Hide RPC URL" : "Show RPC URL"}
                  icon={visible ? <ViewOffIcon /> : <ViewIcon />}
                  variant="ghost"
                  size="sm"
                  onClick={() => setVisible(!visible)}
                />
              </InputRightElement>
            </InputGroup>
            {issue && <FormErrorMessage role="alert">{issue}</FormErrorMessage>}
          </FormControl>
        </Box>
        <Button
          type="submit"
          variant="brand"
          isLoading={saving}
          loadingText="Checking endpoint"
          isDisabled={wallet.busy || !url.trim() || (state.enabled && url.trim() === state.rpcUrl)}
        >
          {state.enabled ? "Save endpoint" : "Enable Stealth network"}
        </Button>
      </VStack>
      {state.enabled && (
        <Button
          variant="ghost"
          size="sm"
          alignSelf="flex-end"
          isDisabled={wallet.busy}
          onClick={() => void submit(false)}
        >
          Turn off Stealth network
        </Button>
      )}
    </VStack>
  );
}

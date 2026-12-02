import { Button, FormControl, FormLabel, Text, Textarea, useClipboard, VStack } from "@chakra-ui/react";
import { useState } from "react";

export function EnvelopeExchange({
  envelope,
  instruction,
  submitLabel,
  requestLabel = "Request for LocalVault",
  copyLabel = "Copy request",
  busy,
  submit,
}: {
  envelope: string;
  instruction: string;
  submitLabel: string;
  requestLabel?: string;
  copyLabel?: string;
  busy: boolean;
  submit(response: string): void;
}) {
  const [response, setResponse] = useState("");
  const { hasCopied, onCopy } = useClipboard(envelope);
  return (
    <VStack align="stretch" spacing={3}>
      <Text fontSize="sm">{instruction}</Text>
      <FormControl>
        <FormLabel>{requestLabel}</FormLabel>
        <Textarea fontFamily="mono" fontSize="xs" rows={3} isReadOnly value={envelope} />
      </FormControl>
      <Button variant="outline" onClick={onCopy}>
        {hasCopied ? "Copied" : copyLabel}
      </Button>
      <FormControl>
        <FormLabel>Response from LocalVault</FormLabel>
        <Textarea
          fontFamily="mono"
          fontSize="xs"
          rows={3}
          spellCheck={false}
          value={response}
          onChange={(e) => setResponse(e.target.value)}
        />
      </FormControl>
      <Button isDisabled={busy || !response.trim()} onClick={() => submit(response.trim())}>
        {submitLabel}
      </Button>
    </VStack>
  );
}

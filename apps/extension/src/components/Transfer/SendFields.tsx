import { Input, type InputProps } from "@chakra-ui/react";

export function SendRecipientInput(props: InputProps) {
  return (
    <Input
      id="send-recipient"
      fontFamily="mono"
      fontSize="md"
      autoComplete="off"
      spellCheck={false}
      {...props}
    />
  );
}

export function SendAmountInput(props: InputProps) {
  return (
    <Input
      id="send-amount"
      placeholder="0.0"
      fontFamily="mono"
      fontSize="lg"
      fontWeight="500"
      inputMode="decimal"
      autoComplete="off"
      {...props}
    />
  );
}

import { HStack, Text } from "@chakra-ui/react";
import { CopyButton } from "@/components/CopyButton";

export function CopyValue({ value, label }: { value: string; label: string }) {
  return (
    <HStack align="start" spacing={1}>
      <Text fontSize="xs" fontFamily="mono" overflowWrap="anywhere" flex={1}>
        {value}
      </Text>
      <CopyButton value={value} label={`Copy ${label}`} />
    </HStack>
  );
}

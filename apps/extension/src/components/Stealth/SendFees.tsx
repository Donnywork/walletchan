import { Button, FormControl, FormLabel, HStack, Input, Text, VStack } from "@chakra-ui/react";
import { useState } from "react";
import { formatGwei } from "viem";
import { GasFeePopover } from "@/components/GasEstimate/GasFeePopover";
import { displayAmount } from "./model";
import { parseFees, type SendPreview } from "./sendModel";

export type ReviewFees = NonNullable<ReturnType<typeof parseFees>>;

export function SendFees({
  item,
  busy,
  open,
  setOpen,
  apply,
}: {
  item: SendPreview;
  busy: boolean;
  open: boolean;
  setOpen(value: boolean): void;
  apply(fees: ReviewFees): void;
}) {
  const [custom, setCustom] = useState(false);
  const [maxFee, setMaxFee] = useState("");
  const [tip, setTip] = useState("");
  const close = () => {
    setOpen(false);
    setCustom(false);
  };
  const selected = item.gasTier === "normal" ? "standard" : item.gasTier;
  const fees = parseFees("custom", maxFee, tip);
  return (
    <GasFeePopover
      expanded={open}
      fiatFee={null}
      nativeFee={`Up to ${displayAmount(item.maximumFees, "eth")}`}
      tier={selected}
      onToggle={() => (open ? close() : setOpen(true))}
      onClose={close}
      showPicker
      customEditorOpen={custom}
      gasLimit={item.steps.reduce((sum, step) => sum + BigInt(step.gas), 0n)}
      nativePriceUsd={null}
      nativeCurrencySymbol="ETH"
      selectedTier={selected ?? "custom"}
      isDisabled={busy}
      onTierChange={(tier) => {
        if (tier === "custom") {
          setMaxFee(formatGwei(BigInt(item.maxFeePerGas)));
          setTip(formatGwei(BigInt(item.maxPriorityFeePerGas)));
          setCustom(true);
        } else {
          close();
          apply({ gasTier: tier === "standard" ? "normal" : tier });
        }
      }}
      fallbackContent={null}
      customEditor={
        <VStack align="stretch" spacing={2}>
          <FormControl>
            <FormLabel>Maximum fee per gas (gwei)</FormLabel>
            <Input inputMode="decimal" value={maxFee} onChange={(e) => setMaxFee(e.target.value)} />
          </FormControl>
          <FormControl>
            <FormLabel>Priority fee per gas (gwei)</FormLabel>
            <Input inputMode="decimal" value={tip} onChange={(e) => setTip(e.target.value)} />
          </FormControl>
          {!fees && (
            <Text fontSize="xs" color="status.error.emphasis">
              Enter valid fees. The priority fee must fit within the maximum.
            </Text>
          )}
          <HStack justify="end">
            <Button size="sm" variant="secondary" onClick={() => setCustom(false)}>
              Back
            </Button>
            <Button
              size="sm"
              variant="brand"
              isDisabled={!fees || busy}
              onClick={() => {
                if (fees) {
                  close();
                  apply(fees);
                }
              }}
            >
              Apply
            </Button>
          </HStack>
        </VStack>
      }
    />
  );
}

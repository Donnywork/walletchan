import { Button, FormControl, FormLabel, Input, Select, Text, VStack } from "@chakra-ui/react";
import { useState } from "react";
import type { SwapQuote } from "@/chrome/stealth/swap";
import { displayAmount, rawAmount, USDC, type Match } from "./model";
import type { Wallet } from "./useStealthWallet";
export function AddressSwap({ wallet, match, prepared }: { wallet: Wallet; match: Match; prepared(): void }) {
  const [sell, setSell] = useState<SwapQuote["sell"]>("eth");
  const [amount, setAmount] = useState("");
  const [quote, setQuote] = useState<SwapQuote | null>(null);
  const output = sell === "eth" ? USDC : "eth";
  return (
    <VStack align="stretch" spacing={3}>
      <FormControl>
        <FormLabel>Sell</FormLabel>
        <Select
          value={sell}
          isDisabled={wallet.busy}
          onChange={(e) => {
            setSell(e.target.value as typeof sell);
            setQuote(null);
            setAmount("");
          }}
        >
          <option value="eth">ETH → USDC</option>
          <option value="usdc">USDC → ETH</option>
        </Select>
      </FormControl>
      <FormControl>
        <FormLabel>Amount</FormLabel>
        <Input
          value={amount}
          inputMode="decimal"
          isDisabled={wallet.busy}
          onChange={(e) => {
            setAmount(e.target.value);
            setQuote(null);
          }}
        />
      </FormControl>
      <Button
        variant="outline"
        isDisabled={wallet.busy || !amount}
        onClick={() =>
          void wallet.run(async () => {
            setQuote(null);
            const asset = sell === "eth" ? "eth" : USDC;
            const units = rawAmount(amount, asset);
            if (
              BigInt(units) >
              BigInt(match.balances.find((b) => b.asset.toLowerCase() === asset.toLowerCase())?.amount ?? "0")
            )
              throw new Error("Amount exceeds this address’s balance.");
            setQuote(
              await wallet.call<SwapQuote>("quoteSwap", {
                sell,
                amount: units,
                stealthAddress: match.stealthAddress,
              }),
            );
          })
        }
      >
        Get quote
      </Button>
      {quote && (
        <>
          <Text>Estimated output · {displayAmount(quote.output, output)}</Text>
          <Text>Minimum received · {displayAmount(quote.minimum, output)}</Text>
          <Text fontSize="sm" color="fg.secondary">
            Uniswap V2 · 0.5% slippage · Expires {new Date(quote.deadline * 1000).toLocaleTimeString()}
          </Text>
          {quote.needsApproval && (
            <Text>
              Approve {displayAmount(quote.amount, USDC)} for the router. Once confirmed, get a fresh quote to
              sign the swap.
            </Text>
          )}
          <Button
            variant="brand"
            isDisabled={wallet.busy}
            onClick={() =>
              void wallet.run(async () => {
                await wallet.call(quote.needsApproval ? "approve" : "swap", {
                  ...quote,
                  stealthAddress: match.stealthAddress,
                });
                prepared();
              })
            }
          >
            {quote.needsApproval ? "Review token approval" : "Review swap"}
          </Button>
        </>
      )}
    </VStack>
  );
}

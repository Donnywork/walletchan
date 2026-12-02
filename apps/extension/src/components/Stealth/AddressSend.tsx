import { Button, FormControl, FormLabel, Input, Select, Text, VStack } from "@chakra-ui/react";
import { useState } from "react";
import { isAddress } from "viem";
import { CopyValue } from "./CopyValue";
import { assetLabel, rawAmount, type Asset, type Balance, type Match } from "./model";
import type { Wallet } from "./useStealthWallet";

export function AddressSend({
  match,
  initialAsset,
  owner,
  ownAddresses,
  wallet,
  prepared,
}: {
  match: Match;
  initialAsset?: Asset;
  owner: string;
  ownAddresses: string[];
  wallet: Wallet;
  prepared(): void;
}) {
  const funded = match.balances.filter((b) => BigInt(b.amount) > 0n);
  const [selected, setSelected] = useState(initialAsset ?? funded[0]?.asset ?? "eth");
  const balance: Balance | undefined = funded.find((b) => b.asset === selected);
  const [destination, setDestination] = useState("");
  const [amount, setAmount] = useState("");
  const own = destination.trim().toLowerCase() === owner.toLowerCase();
  const otherOwn = !own && ownAddresses.some((a) => a.toLowerCase() === destination.trim().toLowerCase());
  return (
    <VStack align="stretch" spacing={2}>
      <Text fontSize="sm">From</Text>
      <CopyValue label="sender address" value={match.stealthAddress} />
      <FormControl>
        <FormLabel>Asset</FormLabel>
        <Select
          value={selected}
          onChange={(e) => {
            setSelected(e.target.value as typeof selected);
            setAmount("");
          }}
        >
          {funded.map((b) => (
            <option key={b.asset} value={b.asset}>
              {assetLabel(b.asset) === "raw units" ? b.asset : assetLabel(b.asset)}
            </option>
          ))}
        </Select>
      </FormControl>
      <FormControl>
        <FormLabel>Amount ({assetLabel(selected)})</FormLabel>
        <Input value={amount} inputMode="decimal" onChange={(e) => setAmount(e.target.value)} />
      </FormControl>
      <FormControl>
        <FormLabel>Destination address</FormLabel>
        <Input spellCheck={false} value={destination} onChange={(e) => setDestination(e.target.value)} />
      </FormControl>
      {own && (
        <Text role="alert" color="status.warning.fg">
          Sending here publicly links this payment to your main account.
        </Text>
      )}
      {otherOwn && (
        <Text role="alert" color="status.warning.fg">
          This destination is another wallet account. Sending will publicly link it to the payment.
        </Text>
      )}
      <Button
        variant="outline"
        isDisabled={wallet.busy || !balance || !amount || !isAddress(destination.trim())}
        onClick={() =>
          void wallet.run(async () => {
            const units = rawAmount(amount, selected);
            if (!balance || BigInt(units) > BigInt(balance.amount))
              throw new Error("Amount exceeds the recorded balance. Refresh the balance to check again.");
            await wallet.call("withdraw", {
              stealthAddress: match.stealthAddress,
              asset: selected,
              amount: units,
              recipient: destination.trim(),
            });
            prepared();
          })
        }
      >
        Review send
      </Button>
    </VStack>
  );
}

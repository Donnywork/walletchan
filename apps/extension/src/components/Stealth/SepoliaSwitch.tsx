import { Button, Text, VStack } from "@chakra-ui/react";
import ChainIcon from "@/components/ChainIcon";
import { FromAccountDisplay } from "@/components/FromAccountDisplay";
import { SendForm } from "@/components/Transfer/SendForm";
import { ListItem, ListItemContent, ListItemMeta, ListItemTitle, ListSurface } from "@/components/ui";

export function SepoliaSwitch({ address, chainId, chainName, onBack, onSwitch }: {
  address: string;
  chainId: number;
  chainName: string;
  onBack(): void;
  onSwitch(): void;
}) {
  return (
    <SendForm
      title="Send privately"
      onBack={onBack}
      sender={<FromAccountDisplay address={address} chainId={chainId} />}
    >
      <VStack align="stretch" spacing={1}>
        <Text as="h2" fontSize="lg" fontWeight="600">Switch network</Text>
        <Text fontSize="sm" color="fg.secondary">LocalVault uses Sepolia for stealth payments.</Text>
      </VStack>
      <ListSurface aria-label="Payment network">
        <ListItem>
          <ChainIcon chainId={chainId} chainName={chainName} size="28px" withChip />
          <ListItemContent>
            <ListItemMeta>Current network</ListItemMeta>
            <ListItemTitle>{chainName}</ListItemTitle>
          </ListItemContent>
        </ListItem>
        <ListItem>
          <ChainIcon chainId={11155111} chainName="Ethereum Sepolia" size="28px" withChip />
          <ListItemContent>
            <ListItemMeta>Payment network</ListItemMeta>
            <ListItemTitle>Ethereum Sepolia</ListItemTitle>
          </ListItemContent>
        </ListItem>
      </ListSurface>
      <Button variant="brand" w="full" minH="44px" onClick={onSwitch}>Switch to Sepolia</Button>
    </SendForm>
  );
}

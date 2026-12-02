import { Box, Flex, HStack, IconButton, Image, Text } from "@chakra-ui/react";
import { ExternalLinkIcon } from "@chakra-ui/icons";
import { blo } from "blo";
import { useState } from "react";
import MiddleTruncatedAddress from "@/components/MiddleTruncatedAddress";
import { CopyButton } from "@/components/CopyButton";
import { QRCodeModal } from "@/components/QRCodeModal";
import { AddressQrButton } from "@/components/shared/AddressQrButton";
import { SEPOLIA_ETHERSCAN_URL } from "@/constants/externalUrls";

export function StealthAddressCard({
  address,
  label,
  child,
}: {
  address: string;
  label: string;
  child: boolean;
}) {
  const [showQr, setShowQr] = useState(false);
  return (
    <HStack
      minH="64px"
      spacing={3}
      bg="surface.raised"
      borderWidth="1px"
      borderColor="border.default"
      borderRadius="lg"
      px={3}
      py={2.5}
    >
      <Image src={blo(address as `0x${string}`)} alt="" boxSize={9} borderRadius="md" />
      <Box minW={0} flex={1}>
        <Text fontSize="md" fontWeight="600" noOfLines={1}>
          {label}
        </Text>
        <HStack spacing={0} minW={0} color="fg.secondary">
          <Flex minW={0} flex={1}>
            <MiddleTruncatedAddress address={address} />
          </Flex>
          {child && <AddressQrButton label="Show QR code for this address" onClick={() => setShowQr(true)} />}
          <CopyButton value={address} label="Copy address" />
          {child && (
            <IconButton
              as="a"
              href={SEPOLIA_ETHERSCAN_URL + "/address/" + address}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="View this address on Sepolia Etherscan"
              title="View on Sepolia Etherscan"
              icon={<ExternalLinkIcon />}
              size="xs"
              minW="24px"
              w="24px"
              h="24px"
              variant="ghost"
              color="fg.secondary"
            />
          )}
        </HStack>
      </Box>
      {child && showQr && (
        <QRCodeModal isOpen title="This address" address={address} onClose={() => setShowQr(false)} />
      )}
    </HStack>
  );
}

import { Icon, IconButton } from "@chakra-ui/react";

const QrCodeIcon = () => (
  <Icon viewBox="0 0 24 24" boxSize="14px" aria-hidden="true">
    <path
      d="M3 3h6v6H3V3Zm12 0h6v6h-6V3ZM3 15h6v6H3v-6Zm12 0h2v2h-2v-2Zm4 0h2v2h-2v-2Zm-4 4h2v2h-2v-2Zm4 0h2v2h-2v-2Z"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
    />
  </Icon>
);

export function AddressQrButton({
  onClick,
  label = "Show active address QR code",
}: {
  onClick(): void;
  label?: string;
}) {
  return (
    <IconButton
      aria-label={label}
      icon={<QrCodeIcon />}
      size="xs"
      minW="24px"
      w="24px"
      h="24px"
      variant="ghost"
      pointerEvents="auto"
      color="fg.secondary"
      onClick={onClick}
      _hover={{ color: "accent.highlight", bg: "surface.raisedHover" }}
    />
  );
}

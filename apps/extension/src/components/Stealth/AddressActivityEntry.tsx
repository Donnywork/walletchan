import { chakra, Button, HStack, Text } from "@chakra-ui/react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BellIcon,
  CheckIcon,
  ChevronRightIcon,
  LinkIcon,
  RepeatIcon,
} from "@chakra-ui/icons";
import {
  ListItem,
  ListItemContent,
  ListItemDescription,
  ListItemMedia,
  ListItemTitle,
} from "@/components/ui";
import { activityAmount, type ActivityRecord } from "./activityModel";

export const activityIcons = {
  received: ArrowDownIcon,
  sent: ArrowUpIcon,
  announcement: BellIcon,
  swap: RepeatIcon,
  approval: CheckIcon,
  transaction: LinkIcon,
};
export function AddressActivityEntry({
  row,
  hidden,
  open,
  openAddress,
}: {
  row: ActivityRecord;
  hidden: boolean;
  open(button: HTMLButtonElement): void;
  openAddress?(address: string): void;
}) {
  const Icon = activityIcons[row.kind];
  const amount = activityAmount(row, hidden);
  const description = [
    row.timestamp
      ? new Date(row.timestamp).toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })
      : row.event
        ? "Block " + row.event.blockNumber.toLocaleString()
        : "Ethereum Sepolia",
    ["pending", "processing", "reverted", "dropped", "failed"].includes(row.status) ? row.status : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  const content = (
    <>
      <ListItemMedia bg="surface.sunken" boxSize={8} borderRadius="full" display="grid" placeItems="center">
        <Icon boxSize={4} color="fg.secondary" />
      </ListItemMedia>
      <ListItemContent>
        <ListItemTitle fontSize="sm">{row.title}</ListItemTitle>
        <ListItemDescription fontSize="xs">{description}</ListItemDescription>
      </ListItemContent>
      <HStack minW={0} maxW="45%">
        {amount && (
          <Text
            noOfLines={1}
            fontSize="sm"
            fontWeight="600"
            color={row.direction === "receive" ? "chart.positive" : "fg.primary"}
          >
            {amount}
          </Text>
        )}
        <ChevronRightIcon aria-hidden color="fg.muted" />
      </HStack>
    </>
  );
  const label = "Open transaction details for " + row.title;
  if (openAddress && row.address)
    return (
      <ListItem density="compact" p={0} gap={1} pe={2}>
        <chakra.button
          type="button"
          display="flex"
          alignItems="center"
          _hover={{ bg: "surface.raisedHover" }}
          _focusVisible={{ boxShadow: "inset 0 0 0 2px var(--chakra-colors-border-focus)" }}
          aria-label={label}
          flex={1}
          minW={0}
          minH="64px"
          justifyContent="start"
          textAlign="start"
          gap={3}
          px={3}
          onClick={(e) => open(e.currentTarget)}
        >
          {content}
        </chakra.button>
        <Button variant="ghost" size="xs" onClick={() => openAddress(row.address!)}>
          Open address
        </Button>
      </ListItem>
    );
  return (
    <ListItem
      interactive
      as="button"
      density="compact"
      minH="64px"
      aria-label={label}
      onClick={(e) => open(e.currentTarget)}
    >
      {content}
    </ListItem>
  );
}

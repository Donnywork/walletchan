import { Button, Text, VStack } from "@chakra-ui/react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { FullScreenPickerLayer } from "@/components/FullScreenPickerLayer";
import { ListSurface } from "@/components/ui";
import { AddressActivityEntry } from "./AddressActivityEntry";
import { activityRecords, type ActivityRecord } from "./activityModel";
import { StealthTransactionDetails } from "./StealthTransactionDetails";
import { useAddressTransactions } from "./useAddressTransactions";
import type { Wallet, WalletState } from "./useStealthWallet";

export function AddressActivity({
  state,
  wallet,
  address,
  hidden = false,
  visible,
  openAddress,
  detailHost,
  onDetailChange,
}: {
  state: WalletState;
  wallet: Wallet;
  address?: string;
  hidden?: boolean;
  visible?: (value: boolean) => void;
  openAddress?: (address: string) => void;
  detailHost?: RefObject<HTMLDivElement>;
  onDetailChange?: (open: boolean) => void;
}) {
  const owners = state.matches
    .map((m) => m.stealthAddress.toLowerCase())
    .filter((child) => !address || child === address.toLowerCase())
    .sort()
    .join(",");
  const history = useAddressTransactions(wallet.call, address, owners);
  const rows = activityRecords(state, history.rows, address);
  const [selection, setSelection] = useState<ActivityRecord | null>(null);
  const selected = selection && (rows.find((row) => row.id === selection.id) ?? selection);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const scroll = useRef<{ owner: HTMLElement; top: number }[]>([]);
  const hasRows = rows.length > 0;

  useEffect(() => {
    visible?.(hasRows);
    return () => visible?.(false);
  }, [hasRows, visible]);
  useEffect(() => () => onDetailChange?.(false), [onDetailChange]);

  function open(row: ActivityRecord, button: HTMLButtonElement) {
    trigger.current = button;
    scroll.current = [];
    for (let owner = button.parentElement; owner; owner = owner.parentElement)
      if (owner.hasAttribute("data-screen-scroll-owner") || owner.scrollTop)
        scroll.current.push({ owner, top: owner.scrollTop });
    setSelection(row);
    onDetailChange?.(true);
  }
  function close(restore: boolean) {
    setSelection(null);
    onDetailChange?.(false);
    if (restore)
      requestAnimationFrame(() => {
        if (!trigger.current?.isConnected) return;
        for (const { owner, top } of scroll.current) owner.scrollTop = top;
        trigger.current.focus({ preventScroll: true });
      });
  }
  const details = selected && (
    <StealthTransactionDetails
      key={selected.id}
      row={selected}
      hidden={hidden}
      wallet={wallet}
      enabled={state.enabled}
      back={() => close(true)}
      openAddress={
        openAddress &&
        ((child) => {
          close(false);
          openAddress(child);
        })
      }
    />
  );
  return (
    <>
      <VStack align="stretch" spacing={2}>
        {hasRows && (
          <ListSurface aria-label="Transaction activity">
            {rows.map((row) => (
              <AddressActivityEntry
                key={row.id}
                row={row}
                hidden={hidden}
                open={(button) => open(row, button)}
                openAddress={openAddress}
              />
            ))}
          </ListSurface>
        )}
        {!hasRows && address && !history.error && (
          <Text fontSize="sm" color="fg.secondary">
            {history.loading ? "Loading activity…" : "No saved transactions yet."}
          </Text>
        )}
        {history.error && (
          <Button variant="ghost" onClick={history.retry}>
            {history.error} Retry
          </Button>
        )}
        {history.more && (
          <Button size="sm" variant="ghost" isLoading={history.loading} onClick={history.more}>
            Older address transactions
          </Button>
        )}
      </VStack>
      {details &&
        (detailHost?.current ? (
          createPortal(details, detailHost.current)
        ) : (
          <FullScreenPickerLayer>{details}</FullScreenPickerLayer>
        ))}
    </>
  );
}

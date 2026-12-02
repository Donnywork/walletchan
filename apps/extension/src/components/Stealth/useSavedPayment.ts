import { useEffect, useState } from "react";
import type { SendPreview } from "./sendModel";
import type { Wallet } from "./useStealthWallet";

export function useSavedPayment(
  item: SendPreview,
  wallet: Wallet,
  editable: boolean,
  onExit: () => void,
) {
  const [submitting, setSubmitting] = useState(false);
  const [request, setRequest] = useState<SendPreview["offlineRequest"]>();
  const [watching, setWatching] = useState(false);
  const next = item.steps.find((step) => step.status !== "confirmed");
  const reverted = next?.status === "reverted";
  const { busy, run, call } = wallet;
  useEffect(() => {
    if (!watching || busy || item.status !== "pending" || next?.status !== "pending") return;
    const timer = window.setTimeout(
      () =>
        void run(async () => {
          setWatching(false);
          const result = await call<SendPreview>("pollSend", { id: item.id });
          setRequest(result.offlineRequest);
          setWatching(result.steps.some((step) => step.status === "pending"));
        }),
      12_000,
    );
    return () => window.clearTimeout(timer);
  }, [watching, busy, item.id, item.status, next?.status, run, call]);
  const submit = (response?: string) =>
    wallet.run(async () => {
      setSubmitting(true);
      setWatching(false);
      try {
        const result = await wallet.call<SendPreview>(
          item.status === "review" ? "confirmSend" : "resumeSend",
          {
            id: item.id,
            response,
            ...(reverted ? { retryHash: next.hash } : {}),
          },
        );
        setRequest(result.offlineRequest);
        setWatching(!result.offlineRequest && result.steps.some((step) => step.status === "pending"));
      } finally {
        setSubmitting(false);
      }
    });
  const dismiss = () =>
    wallet.run(async () => {
      await wallet.call("dismissSend", { id: item.id });
      onExit();
    });
  const discard = () =>
    wallet.run(async () => {
      await wallet.call("cancelSend", { id: item.id });
      if (!editable) onExit();
    });
  return { request, next, reverted, submitting, watching, submit, dismiss, discard };
}

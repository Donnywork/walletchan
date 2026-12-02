export const BACKGROUND_STEALTH_MESSAGE_TYPES = ["stealthWallet"] as const;

type RouteResult = { handled: false } | { handled: true; keepChannelOpen: boolean };

export function routeStealthMessage(
  message: Record<string, unknown>,
  trustedWalletUi: boolean,
  sendResponse: (value: unknown) => void,
): RouteResult {
  if (message.type !== "stealthWallet") return { handled: false };
  if (!trustedWalletUi) {
    sendResponse({ success: false, error: "Unauthorized" });
    return { handled: true, keepChannelOpen: false };
  }
  void import("../stealth/handlers")
    .then(({ handleStealthWallet }) => handleStealthWallet(message))
    .then((data) => sendResponse({ success: true, data }))
    .catch((error) =>
      sendResponse({
        success: false,
        error: error instanceof Error ? error.message : "Stealth wallet operation failed",
      }),
    );
  return { handled: true, keepChannelOpen: true };
}

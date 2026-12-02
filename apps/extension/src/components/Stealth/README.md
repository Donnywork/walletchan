# Stealth payments

Transfer switches to its **Send privately** screen for LocalVault, private-key and seed senders. It uses the same SendForm layout, token picker and input controls as public Send. Recipient lookup runs as the user types. A pasted stealth
meta-address opens that mode directly. `RegistryOffer` asks the
trusted background for a registered Sepolia recipient after typing settles.
The wallet loads the stealth dialog with the home screen so opening Receive or a saved address does not fetch a versioned dialog chunk after an extension rebuild. The LocalVault account home provides Receive directly. Send offers a Sepolia switch for LocalVault. Each ordered step uses a copy-paste request and waits for the previous receipt.

`useStealthWallet` sends account-scoped commands to the wallet-only router and
refreshes the account view when the saved payment changes. Changes to the network, scan checkpoints,
signatures, RPC requests and broadcasts belong to the background. The UI
receives public envelopes, balances, transaction hashes and RPC configuration.
Address screens provide local copying and user-opened Sepolia explorer links.

- `Network` shares the endpoint editor between Receive and Send. The URL is visible while editing, with a control to hide it. A failed endpoint check appears beside the field.
- `SepoliaSwitch` keeps the current network, payment network and switch action together. Native ETH uses the shared advanced data editor. The private payment review displays the exact public bytes.
- `PrivateSendAmount` shares the Send amount slider and MAX button. It reads the sender’s selected asset balance through the configured Sepolia RPC. ETH MAX reserves fees for both the transfer and its announcement.
- `SendAsset` limits the shared picker to Sepolia ETH, pinned USDC and custom contracts entered in raw units. `SendFees` renders the shared review-only Gas fee popover. Fee and delivery-mode edits replace the unsigned quote while keeping its one-time address.
- `PaymentReview` uses the shared confirmation screen, outcome card, transaction rows, fee disclosure and fixed action bar. `useSavedPayment` polls and resumes the selected payment. Done dismisses its confirmed receipt and returns to wallet home. Back to edit restores the current form. A reopened unsigned request offers Discard draft.
- `AccountPortfolio` combines same-chain asset balances and lists funded child addresses below the main account’s holdings. Each child prices its own funded balances with matching Sepolia tokens from the owning account’s local portfolio snapshot. The address uses the home portfolio balance header, chart and USD formatting. Unpriced Sepolia holdings contribute $0.00 to the total and show $0.00 beside their token quantities. Its actions are Send, Swap and Sign. Selecting an asset opens its action sheet. The address card provides QR, copy and Sepolia Etherscan controls for that address. Each Activity row opens a full Transaction details page. Back restores the selected row. Confirmed transfers with known amounts show balance changes. Announcements link to the transaction logs and public registry. The parent Activity includes spent addresses and separate transaction proofs, when known.
- Receive checks the owning account’s public Sepolia registration on entry when its RPC is enabled. It displays a copyable registered meta-address or the registration form. Failed reads offer Retry.
- `Receive`, `Scan` and `EnvelopeExchange` handle registration, batch matching and signed responses on separate screens. Reopening Scan restores a saved scan request. If the next batch could not load after applying matches,
  **Continue scan** resumes from the saved position.
- `model` validates display units and scan block entry. The SDK pins and
  deployment addresses come from the background domain. `CopyValue` uses
  the wallet’s clipboard control.

The renderer input checks are covered by `tests/stealth/uiModel.test.ts`.
Use the LocalVault repository’s `docs/ACCEPTANCE_SA1.md` for the paired
extension and vault walkthrough.

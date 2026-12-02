# Sepolia stealth payments

The wallet UI sends `stealthWallet` actions to the service worker. The master session and selected account authorize each action. All chain reads and signed transaction submissions use the Stealth network switch and the user's Sepolia endpoint.

| Files | Responsibility |
| --- | --- |
| `handlers.ts`, `session.ts`, `rpc.ts` | Dispatch, authenticated account binding, network settings and per-call endpoint checks. |
| `repository.ts` | Validate, read and serialize changes to `chrome.storage.local.stealthV1`. This state links an owner to one-time addresses. |
| `deployment.ts`, `registry.ts`, `sdk.ts` | Verify Sepolia, check contract bytecode, resolve recipients, validate both compressed keys, generate a fresh address and ERC-5564 metadata. |
| `gasPolicy.ts`, `send.ts`, `tokenPreflight.ts` | Store the measured registration and withdrawal limits, build fee and top-up previews, and check ERC-20 transfer behavior. |
| `sendActions.ts`, `sendExecution.ts` | Bind private-key or seed accounts, verify receipts, and recover ordered or atomic sends from durable hashes. |
| `announcementLogs.ts`, `scanState.ts`, `announcements.ts`, `scanActions.ts` | Filter public logs, bind scan replies to individual batches, check matched balances and advance the finalized checkpoint. |
| `vaultFlow.ts`, `vaultActions.ts` | Prepare registration, address send, router approval and swap envelopes, verify the signed bytes, journal the hash and check settlement. |
| `submissions.ts`, `../localVault/nonceReservation.ts` | Share pending sender/nonce reservations across ordinary LocalVault transactions and stealth submissions. |

The Announcer and Registry runtime fixtures in `tests/stealth/sepolia-runtime.json` are the Sourcify-verified deployed Sepolia bytecode. Their Keccak hashes are pinned in `deployment.ts`. The CREATE2 salts and constructor inputs are published in ScopeLift's deployment records. The Registry constructor stores the chain ID and the domain separator for its deployed address. [ScopeLift Sepolia deployment records](https://github.com/ScopeLift/stealth-address-erc-contracts/tree/main/broadcast/Deploy.s.sol/11155111) · [Announcer verification](https://sourcify.dev/server/v2/contract/11155111/0x55649E01B5Df198D18D95b5cc5051630cfD45564?fields=runtimeBytecode) · [Registry verification](https://sourcify.dev/server/v2/contract/11155111/0x6538E6bf4B0eBd30A8Ea093027Ac2422ce5d6538?fields=runtimeBytecode)

The wallet keeps spending and viewing keys in LocalVault. On the sender side, the pinned ScopeLift SDK uses a fresh ephemeral secret for each payment. [SDK review](../../../../../_docs/ERC5564_SDK_REVIEW.md)

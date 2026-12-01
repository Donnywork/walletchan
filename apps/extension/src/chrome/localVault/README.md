# LocalVault audit domain

A `localVault` account is the public address of a key held by the separate
LocalVault program. WalletChan never holds the key. The account is not a
direct signer, so every shared signing path rejects it; this domain is its
only effect path. Envelope spec: LocalVault `docs/ENVELOPE.md`.

- `policy.ts` limits signing to plain ETH transfers on Sepolia. It rejects
  calldata, replacements and unsupported metadata. The renderer checks it
  before Confirm and the background enforces it on both calls.
- `envelope.ts` builds the v1 `signTransaction` request, checks the pasted
  JSON fields after `JSON.parse`, and verifies a signed transaction (canonical
  type-0x02 bytes, unsigned part equal to the request, low-S, recovered
  sender, hash). Same rules as LocalVault's `signer.VerifyResponse`.
- `accountHandlers.ts` owns master-gated `addLocalVaultAccount` (public
  address only, under the wallet-secret lock, like Ledger account import).
- `transactionExecution.ts` prepares the envelope using the pending nonce and
  reviewed fees. The `localVaultRequest:{txId}` session entry binds the envelope
  to its master session. A prepared entry from an older version requires a new
  confirmation. Submit verifies the response, checks the RPC chain and nonce,
  and claims the sender and chain across concurrent requests. Under the wallet
  operation lock it checks recorded nonce usage and journals the verified hash
  before consuming the pending prompt.
- `authority.ts` restores the master session on entry and checks the live
  account, authentication generation and site permission before broadcast.
- `broadcast.ts` pins reads and the single raw POST to the same configured
  endpoint using `secureHttpTransport`. It checks live authority at dispatch.
  A matching hash or `already known` acknowledges the send. An explicit node
  refusal fails the request. An ambiguous response leaves the verified hash
  pending for receipt polling and keeps its nonce reserved.
- `resultJournal.ts` delivers the provider result and clears the optional
  IndexedDB history flag `localVaultResultPending` after delivery. Startup
  recovers interrupted delivery. A surviving review proves that the POST never
  began. After review removal, a crash can leave the send outcome uncertain,
  including a crash just before dispatch. Recovery polls the recorded hash
  without submitting the bytes again.
- [History maintenance](../history/README.md) keeps these recovery rows when
  transaction history is cleared for all or selected accounts.

Dependencies point inward: `background/localVaultRouter.ts` →
`accountHandlers.ts` / `transactionExecution.ts` → authority, broadcast,
journal, envelope and policy. The receipt startup path uses `resultJournal.ts`.
Effects include session storage, the configured Sepolia RPC, transaction
history and `txResult:*`.
Tests: `tests/localVault/`.

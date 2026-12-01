# LocalVault tests

Tests cover the request envelope shape, response field checks and
signed-transaction verification (valid key and nonce 0
accepted; another key, changed fields, wrong hash, legacy type and high-s
signatures rejected). Additional tests cover the Sepolia send policy, preparation
and submit refusals with mocked storage and RPC, and the router's message
ownership and pending-request claims on prepare and submit.

`transactionExecution.test.ts` exercises both handlers using mocked Chrome
storage and fetch, plus the real history repository backed by fake IndexedDB.
It checks the reviewed bytes against `go-transfer.json` and submits its exact
response. The fixture was produced offline with the sibling Go signer's
`EncodeUnsigned`, `Prepare`, `Sign` and `VerifyResponse`, go-ethereum v1.17.10,
and test scalar 1. Only the request ID source is fixed for this round trip.

Interleaving tests change session, account and site permission during cleanup,
submit two signed requests sharing a nonce, and exercise response ambiguity.
History-clearing tests cover all and selected accounts, during dispatch and
after an uncertain response. They check that pending hashes and undelivered
results survive clearing and that the same nonce cannot be submitted again.
Storage failures cover the write ahead of the POST, the history update after
acceptance, and provider result delivery. Startup recovery consumes an
interrupted journal and emits the terminal result without another POST.

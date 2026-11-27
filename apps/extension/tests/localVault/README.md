# LocalVault tests

Tests cover the request envelope shape, response field checks and
signed-transaction verification (valid key and nonce 0
accepted; another key, changed fields, wrong hash, legacy type and high-s
signatures rejected). Additional tests cover the M1 send policy, preparation
and submit refusals with mocked storage and RPC, and the router's message
ownership and pending-request claim on submit.

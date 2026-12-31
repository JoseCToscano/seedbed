# Consumer app: your tests on a seedbed environment

A small payments app written the way any Stellar app is (plain `@stellar/stellar-sdk`, no seedbed imports): a customer
quotes and swaps XLM into USDC on the SDEX, then pays a shop in USDC. Its tests in [`test/shop.test.ts`](test/shop.test.ts)
run against a real testnet environment that seedbed grows from [`seedbed.yaml`](seedbed.yaml): a customer (`alice`)
holding 100 USDC, a `shop` with a USDC trustline, and an XLM/USDC order book.

## Run it locally

From the repo root (after `pnpm install`). **This writes to public testnet** (friendbot, then real transactions); it
never touches mainnet.

```bash
pnpm seedbed apply -f examples/consumer-app/seedbed.yaml      # grow the environment (~40 s the first time)
pnpm seedbed env   -f examples/consumer-app/seedbed.yaml      # keypairs into .seedbed/consumer-app.env (mode 600, never printed)
pnpm exec vitest run --root examples/consumer-app              # the app's tests: swap 50 XLM -> USDC, pay the shop 25 USDC
```

The tests read addresses from the lock file and keys from the env file. Override the paths with:

| Variable | Default |
|---|---|
| `SEEDBED_LOCK` | `examples/consumer-app/seedbed.lock.json` |
| `SEEDBED_ENV_FILE` | `.seedbed/consumer-app.env` |

The tests spend what they use (alice's XLM and USDC, a maker bid). Run `pnpm seedbed apply -f examples/consumer-app/seedbed.yaml`
again and seedbed puts it back ([log](../../docs/evidence/consumer-app-local.txt)).

## In CI

[`.github/workflows/consumer-example.yml`](../../.github/workflows/consumer-example.yml) does the same three steps on a
GitHub-hosted runner with this repo's own Action ([log of a green run](../../docs/evidence/gh-actions-consumer-example.txt)).

# Sotto

Stock and token markets on Robinhood Chain.

Sotto is an independent, non-custodial web interface that routes spot orders for 14 Robinhood stock tokens against USDG through existing Uniswap v3 pools on Robinhood Chain (4663). It holds no funds, deploys no contract in the order path, and charges no Sotto fee. Only the user's wallet signs.

Live: https://www.sottomrkt.xyz

## Safety notes

- Exact-amount approvals, per-order caps, a reference-price deviation guard, minimum received, a five-minute deadline, and an on-chain pre-flight check.
- Contract addresses shown in the interface link to Blockscout so anyone can verify them.
- The interface is unaudited. There is no SOTTO token.
- Stock tokens are high-risk, restricted products. Availability depends on the issuer's restrictions and the law that applies to each user. This is not financial advice.

## Run

Static site plus Vercel functions in `api/`. Deploy the folder to Vercel. No server signing keys are used.

The three PNG app icons used by the live site are not included in this text snapshot.

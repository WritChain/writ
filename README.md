# WRIT

![WRIT, the chain for things worth writing down](client/og.png)

**The chain for things worth writing down.** WRIT is a proof-of-work layer 1 that keeps public records. You write a short text under a topic, others put coins behind it, and anyone can prove it from any device.

<!-- links -->
- Live testnet, explorer, wallet and apps: https://writchain.org
- Documentation: https://writchain.org/docs · Whitepaper: https://writchain.org/whitepaper
- X: [@WritChain](https://x.com/WritChain)
- Token: $WRIT launches on Robinhood Chain (chain id 4663) and carries the project to mainnet.
<!-- /links -->

The network described here, `writ-testnet-1`, is a public testnet. Its coin is tWRIT.

## What you can do with it

- **Write a record.** A topic, up to 512 bytes of text, a 32-byte hash. The block dates it and your signature names you.
- **Put weight behind one.** An attestation weighs what it pays. Every hour each topic ranks its 25 heaviest records, and the ranking is part of consensus.
- **Prove one.** Every block header commits to all earlier blocks. A browser that holds one recent header can check a record from any block with under two kilobytes.
- **Anchor files.** One hash stands for a file or a whole folder, and any single file in it can be proven on its own.
- **Build an app without a server.** A topic, a few rules and a page. A guestbook, weekly price calls, file proofs and named pages come with the code.

## Run it

You need Node.js 24 or newer. There is nothing to install.

<!-- clone -->
```bash
git clone https://github.com/WritChain/writ
cd writ
npm start          # a node that mines, with the site on http://localhost:8390
```
<!-- /clone -->

`npm start` gives you a full node, a miner, the explorer, the wallet and all apps in one process. To join other nodes, name one of them:

```bash
node node/index.js --peers wss://HOST/p2p
```

Settings, hosting and Docker are in [docs/NODE.md](docs/NODE.md).

## Use it from code

The library has no dependencies to install. It runs in browsers and in Node.js, and it checks block headers and proofs itself.

```js
import { connect, newWords } from './lib/sdk.js';

const writ = await connect({ node: 'http://localhost:8390' });
const me = writ.wallet(newWords());
await writ.ask('faucet', { address: me.address });

const sent = await writ.write(me, 'reviews/espresso', 'Short, dark, no sugar.');
const record = await writ.settled(sent.id);      // in a block, and proven
await writ.attest(me, record.id, { weight: '0.5' });
```

A web page imports the same file from any node: `import { connect } from 'https://HOST/lib/sdk.js'`.

## Use it from a terminal

```bash
node tools/writ.mjs new --save
node tools/writ.mjs write reviews/espresso "Short, dark, no sugar." --wait
node tools/writ.mjs anchor ./thesis                        # one hash for a folder, and a receipt
node tools/writ.mjs verify ./thesis thesis.writ.json       # has anything changed since?
node tools/miner.mjs --to writ1…                           # mine without running a node
```

## How it works

| Part | What it does | Where |
|---|---|---|
| Blocks | SHA-256d over a 116-byte header, 30 seconds, a new target for every block from the last 45 | `lib/header.js`, `lib/block.js` |
| Coins | 12.5 a block, halving every 4,204,800 blocks, at most 105,119,987.04. All of them are mined | `lib/params.js` |
| Transactions | Unspent outputs. Author, fee and network stand in the signed body, one signature per spending address | `lib/tx.js`, `lib/rules.js` |
| Signatures | SLH-DSA-SHA2-128s (FIPS 205) by default since block 0, secp256k1 as an option | `lib/keys.js`, `lib/fastslh.js` |
| Records | Topics, records, attestations, hourly rankings of 25, all in the state of the chain | `node/state.js` |
| Reorganisations | The branch with the most work wins. Every block taken off restores exactly what it replaced | `node/chain.js` |
| Light client | Checks every header, follows Merkle paths from a record to the newest header | `lib/light.js`, `lib/merkle.js` |
| Peers | WebSockets on the port of the site, headers first, blocks from all peers at once | `node/peers.js` |
| Miner | A hand-built WebAssembly SIMD kernel, the same one in Node.js and in a browser tab | `tools/wasm.mjs`, `lib/pow.js` |
| Site | Plain HTML, CSS and JavaScript modules, no build step | `client/` |

Curve, hash and signature code comes from the [noble](https://paulmillr.com/noble/) libraries, bundled in `lib/vendor`. Hash-based signing has its own fast path, and noble checks each signature it makes before anything leaves the device.

The rules in full, the formats and the limits are in the whitepaper (`client/whitepaper.html`, served at `/whitepaper`). The API and the library are documented at `/docs`.

## Test it

```bash
npm test              # rules, money, ranking, reorganisations, storage, history, mining, light client, apps
npm run test:e2e      # real node processes: sync, forks, crashes, forged blocks, the API, the site, the tools
```

The end-to-end tests use ports 8391 to 8393.

## Origin

The idea of a small SHA-256d chain for proposals and attestations, weighed by their fees and ranked per topic and epoch, comes from [Compute Substrate](https://computesubstrate.org) (CSD), and credit for it belongs there. WRIT is an independent implementation, written from scratch, with its own network, formats and rules. It shares no code with Compute Substrate and is not connected to it. What differs is listed in the [whitepaper](client/whitepaper.html) under "Origin".

## Security

The code is new and has not had an outside review yet. See [SECURITY.md](SECURITY.md) for how to report a problem.

## License

BSD-3-Clause, see [LICENSE](LICENSE). Bundled libraries keep their own licenses, listed in [NOTICE.md](NOTICE.md).

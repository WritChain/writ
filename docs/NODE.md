# Running a node

One process is the node, the miner, the API, the peer port and the site. It needs Node.js 24 or newer and has nothing to install.

```bash
npm start                                         # mines, keeps its data in ./data, site on port 8390
node node/index.js                                # the same without mining
node node/index.js --peers wss://HOST/p2p         # follows another node
```

## Settings

Every setting is an environment variable, and most have a flag. A flag wins over the variable.

| Variable | Flag | Default | What it does |
|---|---|---|---|
| `PORT` | `--port` | 8390 | The one port for the site, the API and peers |
| `DATA_PATH` | `--data` | `./data` | Blocks, files and the node's own key |
| `NETWORK` | `--network` | `testnet` | `regtest` is a private network for tests, where blocks are made on demand |
| `PEERS` | `--peers` | none | Peers to start from, such as `wss://host/p2p`, separated by commas |
| `PUBLIC_P2P` | `--url` | none | The address others can dial this node at. Peers pass it on |
| `MINE` | `--mine` | off | Mine on this node |
| `MINE_TO` | `--to` | the node's address | Who gets the rewards |
| `MINE_THREADS` | `--threads` | 1 or 2 | Threads to mine with |
| `MINE_DUTY` | `--duty` | 1 | The share of their time those threads work, from 0.05 to 1 |
| `MINE_TAG` | `--tag` | none | A few words that go into every block you find |
| `NO_FAUCET` | `--no-faucet` | off | Keeps what the node mines instead of giving 2 tWRIT to newcomers |
| `CLERK` | `--clerk` | off | Writes a price record for BTC and ETH every hour |
| `FILES_MB` | | 256 | Room for files that records name |
| `NODE_KEY` | | from the data folder | The node's key as 64 hex digits, instead of the one it makes for itself |
| `SITE_DOMAIN` | | `site.json` | The domain the site names in its previews |
| `X_HANDLE` | | `site.json` | The X account the site links to |
| `GITHUB_REPO` | | `site.json` | The repository the site links to, as `owner/name` |
| `TOKEN_CA` | | `site.json` | The address of $WRIT on Robinhood Chain. Until it is set the site says "launching" |

`node tools/configure.mjs` writes the last four into `site.json`, the README and the rest in one go.

## The first public node

A network needs at least one node that others can reach and one that mines. One machine can be both:

```
MINE=1
MINE_THREADS=1
MINE_DUTY=0.5
CLERK=1
PUBLIC_P2P=wss://YOUR-DOMAIN/p2p
```

Block 0 is the same for everybody, so nothing has to be copied. The faucet opens by itself once the node's first coins can be spent, 100 blocks in, which takes about 50 minutes. The clerk starts writing prices at the next full hour after that.

## Hosting

Any host that runs a container or Node.js and passes WebSockets through will do.

- **Port.** The image listens on 8080, or on `PORT` if the host sets it.
- **Health check.** `GET /v1/health`.
- **Volume.** Mount one at `/data`. Without it the chain starts over with every deploy, and the node's key and coins are gone.
- **One instance.** Two processes must not share a data folder. To scale, run a second node with its own folder and name the first one in `PEERS`.
- **Size.** A testnet node that also mines uses about 100 MB of memory. 512 MB leaves it room to grow. Mining takes whatever `MINE_THREADS` and `MINE_DUTY` allow.

```bash
docker build -t writ .
docker run -p 8080:8080 -v writ-data:/data -e MINE=1 -e CLERK=1 writ
```

### Does the volume work?

Note the node's address, redeploy, and look again. The key lives in the data folder, so the address only stays the same if the folder did:

```bash
curl -s https://YOUR-DOMAIN/v1/node
```

`address` must not change and `tip.height` must not fall.

## Watching it

| Route | What it tells |
|---|---|
| `/v1/health` | height, whether it is in step with its peers, age of the newest block |
| `/v1/pulse` | `healthy` is false when no block came for twenty block times |
| `/v1/peers` | who is connected, and how much went back and forth |
| `/v1/metrics` | numbers for Prometheus |
| `/v1/state` | a fingerprint of the whole state. Two nodes on the same block give the same one |

## The data folder

| File | What it is |
|---|---|
| `writ-testnet-1.blocks` | every block, in the order they arrived. A node can be rebuilt from this file alone |
| `node-key.json` | the key that holds what the node mined. Back it up and keep it private |
| `faucet.json` | which addresses had their coins today |
| `files/` | files that records name |
| `hidden.txt` | yours to write, see below |

## What you do not want to serve

A record cannot be taken off the chain, and an operator can still decide what their own site shows. Write ids, addresses or file hashes into `hidden.txt` in the data folder, one a line. `#` starts a comment. The node reads the file every 30 seconds. Other nodes are not affected, and neither are the rules.

## Updating

Stop the node, replace the code, start it again. It reads its blocks back and carries on. A change of the rules would be a change of the network's name and come with notes of its own.

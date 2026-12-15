// The numbers the chain runs on. A change to anything here makes a different network.
import { sha256 } from './vendor/noble.js';
import { utf8, hex } from './bytes.js';

export const COIN = 100_000_000n;                         // one coin is 100,000,000 units

const common = {
  ticker: 'WRIT', hrp: 'writ', version: 1,
  maxTxBytes: 100_000, maxInputs: 512, maxOutputs: 512, maxTopicBytes: 128, maxTextBytes: 512, maxExtraBytes: 64,
  maxBlockTxs: 2_000, maxBlockBytes: 2 * 1024 * 1024,
  topK: 25,                                               // how many records a topic's ranking keeps per epoch
  minFeeTx: 10_000n, minFeePerByte: 1n,                   // every transaction: 0.0001, and at least one unit a byte
  minFeePropose: COIN / 4n, minFeeAttest: COIN / 20n,     // a record costs 0.25, an attestation 0.05, and its fee is its weight
  minOutput: 10_000n,
  lwmaWindow: 45, maxSolveFactor: 12, mtpWindow: 11, maxDrift: 120,
  maxHalvings: 64,
};

const network = (p) => { const n = { ...common, ...p }; n.idHash = sha256(utf8(n.id)); n.magic = n.idHash.slice(0, 4); return Object.freeze(n); };

// The public testnet. Four blocks where a two-minute chain has one, so the coins per hour, the epoch in hours and the
// halving in years stay the same while a write confirms four times sooner.
export const TESTNET = network({
  id: 'writ-testnet-1', name: 'WRIT testnet', coin: 'tWRIT',
  blockTime: 30, epochLen: 120, maturity: 100,
  reward: 1_250_000_000n, halving: 4_204_800,             // 12.5 coins a block, halving about every four years
  powLimit: 0x1f00ffff, startBits: 0x1e00ffff, retarget: true,
  genesis: { time: 1_797_280_428, extra: 'btc 980185 15a7ef80464ef8cff40c254428764eaa9685bc22b35f8', nonce: '00000000015cc470' },
});

// A private network for tests: blocks need almost no work and are made on demand.
export const REGTEST = network({
  id: 'writ-regtest', name: 'WRIT regtest', coin: 'rWRIT',
  blockTime: 1, epochLen: 10, maturity: 3,
  reward: 1_250_000_000n, halving: 150,
  powLimit: 0x207fffff, startBits: 0x207fffff, retarget: false, maxDrift: 7200,
  genesis: { time: 1_700_000_000, extra: 'writ-regtest' },
});

export const NETWORKS = { testnet: TESTNET, regtest: REGTEST };

export const epochOf = (P, height) => Math.floor(height / P.epochLen);

// What a block pays its miner, before fees. The genesis block pays nothing: the first coin is mined in block 1.
export function rewardAt(P, height) {
  if (height < 1) return 0n;
  const halvings = Math.floor(height / P.halving);
  return halvings >= P.maxHalvings ? 0n : P.reward >> BigInt(halvings);
}

// Every coin paid out up to and including a height.
export function emittedAt(P, height) {
  let total = 0n;
  for (let era = 0; era < P.maxHalvings; era++) {
    const from = Math.max(1, era * P.halving), to = Math.min(height, (era + 1) * P.halving - 1);
    if (from > height) break;
    total += BigInt(to - from + 1) * (P.reward >> BigInt(era));
  }
  return total;
}
export const maxSupply = (P) => emittedAt(P, P.halving * P.maxHalvings);

export const networkId = (P) => hex(P.idHash);

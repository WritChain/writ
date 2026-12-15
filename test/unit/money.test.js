import test from 'node:test'; import assert from 'node:assert/strict';
import { TESTNET as T, rewardAt, emittedAt, maxSupply } from '../../lib/params.js';
import { bitsToTarget, targetToBits, nextBits, workOf } from '../../lib/header.js';
import { world, P, COIN } from '../helpers.js';

test('the reward halves every 4,204,800 blocks and ends', () => {
  assert.equal(rewardAt(T, 0), 0n, 'block 0 pays nobody'); assert.equal(rewardAt(T, 1), 1_250_000_000n);
  assert.equal(rewardAt(T, T.halving - 1), 1_250_000_000n); assert.equal(rewardAt(T, T.halving), 625_000_000n); assert.equal(rewardAt(T, T.halving * 2), 312_500_000n);
  assert.equal(rewardAt(T, T.halving * 30), 1n); assert.equal(rewardAt(T, T.halving * 31), 0n); assert.equal(rewardAt(T, T.halving * 64), 0n);
});

test('the supply adds up and stays under 105.12 million', () => {
  let sum = 0n; for (let era = 0; era < 64; era++) sum += BigInt(T.halving - (era === 0 ? 1 : 0)) * rewardAt(T, era * T.halving || 1);
  assert.equal(maxSupply(T), sum); assert.equal(maxSupply(T), 10_511_998_703_747_200n); assert.ok(maxSupply(T) < 105_120_000n * COIN);
  assert.equal(emittedAt(T, 0), 0n); assert.equal(emittedAt(T, 1), 1_250_000_000n); assert.equal(emittedAt(T, T.halving), 1_250_000_000n * BigInt(T.halving - 1) + 625_000_000n);
});

test('coins in existence match the schedule, across a halving', () => {
  const w = world(); w.mine(P.halving + 5); let held = 0n; for (const [k, v] of w.chain.state.m) if (k[0] === 'c') held += v.value;
  assert.equal(held, emittedAt(P, w.chain.height)); assert.equal(w.chain.block(w.chain.main[P.halving - 1]).txs[0].outputs[0].value, 1_250_000_000n); assert.equal(w.chain.block(w.chain.main[P.halving]).txs[0].outputs[0].value, 625_000_000n);
});

test('targets pack and unpack', () => {
  for (const b of [0x1f00ffff, 0x1e00ffff, 0x1d00ffff, 0x207fffff, 0x1b0404cb]) assert.equal(targetToBits(bitsToTarget(b)), b);
  assert.equal(bitsToTarget(0x1e80ffff), 0n, 'a negative target is no target'); assert.equal(bitsToTarget(0), 0n); assert.equal(workOf(0x207fffff), 2n); assert.equal(workOf(0x1e00ffff), 16_777_472n);
});

// A miner with a fixed speed against the difficulty rule, with solve times drawn the way proof of work draws them.
function simulate(speed, blocks, stamp = (t) => t) {
  let s = 7; const rnd = () => ((s = (s * 48271) % 2147483647) / 2147483647); let real = 1e9; const heads = [{ time: real, bits: T.startBits }], times = [];
  for (let h = 1; h <= blocks; h++) { const bits = nextBits(T, heads.slice(-46), heads.length - 1), solve = (-Math.log(1 - rnd()) * Number(workOf(bits))) / speed(h); real += solve; times.push(solve); heads.push({ time: Math.max(Math.round(stamp(real, h)), 1), bits }); }
  return { times, heads, real };
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
test('blocks settle at 30 seconds for a slow and for a fast network', () => {
  for (const hps of [300_000, 2e6, 5e8]) { const { times } = simulate(() => hps, 4_000), avg = mean(times.slice(1_500)); assert.ok(avg > 28 && avg < 32, `${hps} H/s gives ${avg.toFixed(1)} s`); }
});
test('the difficulty follows when the hashrate jumps ten times up and back down', () => {
  const { times } = simulate((h) => (h > 1_000 && h <= 2_000 ? 2e7 : 2e6), 3_200);
  assert.ok(mean(times.slice(1_200, 1_990)) > 26 && mean(times.slice(1_200, 1_990)) < 34); assert.ok(mean(times.slice(2_300)) > 26 && mean(times.slice(2_300)) < 34);
});
test('false timestamps do not buy easier blocks', () => {
  const honest = simulate(() => 2e6, 3_000), liar = simulate(() => 2e6, 3_000, (t, h) => (h % 2 ? t + 119 : t - 100));      // every other block as far ahead as allowed, the rest behind
  assert.ok(mean(liar.times.slice(1_000)) > mean(honest.times.slice(1_000)) * 0.9, `${mean(liar.times.slice(1_000)).toFixed(1)} s against ${mean(honest.times.slice(1_000)).toFixed(1)} s`);
});

// Tidy Crowd: a guardrail-first paper bot for the pumpfun-replay
// template. The hello message opens the run; every batch then carries
// one slot of chain events, and this bot answers with its orders for
// that slot. It never reads a clock or a random source, so the two
// sandbox executions produce the same action log byte for byte.
//
// Idea, in one breath: most launches die, so only buy a launch that a
// real crowd already found in its first few slots, refuse to chase a
// curve that has already run far from its opening reserves, keep each
// stake small against the 10 SOL paper balance, and leave quickly on
// profit, loss, age, or a creator sell. A separate tiny probe lane
// watches the pace toward the distinct-coin guardrail and buys the
// cheapest qualifying round trips only when the main lane is behind.

import { runBot } from './vendor/makefun-bot.ts';
import type { Batch, BotState, OrderInput } from './vendor/makefun-bot.ts';

const SOL = 1_000_000_000n;

// Main lane: crowd size inside the opening slots, stake, exits.
const CROWD_MIN = 12;
const CROWD_SLOTS = 4;
const STAKE = 200_000_000n; // 0.2 SOL cap; the reserve cap usually binds first
const TAKE_BPS = 2200n; // bank at +22% over cost, fees included
const STOP_BPS = 1000n; // cut at -10% under cost
const HOLD_SLOTS = 90;
const MAX_OPEN = 6;
// Do not chase: virtual quote reserves start near 30 SOL on a fresh
// curve; above this the crowd has already repriced the coin hard.
const CHASE_CAP = 46_000_000_000n;

// Probe lane: just above the 0.01 SOL round-trip minimum.
const PROBE_STAKE = 11_500_000n;
const PROBE_CROWD = 4;
const PROBE_HOLD = 55;
const PROBE_TAKE_BPS = 900n;
const PROBE_STOP_BPS = 700n;

interface Launch {
  born: number;
  creator: string;
  buyers: Set<string>;
  buyLamports: bigint;
  sellLamports: bigint;
  entered: boolean;
  probe: boolean;
  entrySlot: number;
  creatorSold: boolean;
  peakValue: bigint;
}

const launches = new Map<string, Launch>();
// Mints young enough to still enter, in first-seen order. Entry ages
// cap at 30 slots, so this queue stays tiny however long the replay
// runs; scanning every launch ever seen on every batch would not.
const recent: string[] = [];
let firstSlot = -1;
let enteredCount = 0;

function launchOf(mint: string, slot: number, creator: string): Launch {
  let item = launches.get(mint);
  if (!item) {
    item = {
      born: slot,
      creator,
      buyers: new Set<string>(),
      buyLamports: 0n,
      sellLamports: 0n,
      entered: false,
      probe: false,
      entrySlot: -1,
      creatorSold: false,
      peakValue: 0n,
    };
    launches.set(mint, item);
    recent.push(mint);
  }
  return item;
}

// Mark-to-market of a holding at the curve's latest reserves. This is
// a spot estimate before curve impact and exit fees, so the profit
// trigger sits well above the fee drag on both sides.
function spotValue(state: BotState, mint: string, tokens: bigint): bigint {
  const curve = state.curves.get(mint);
  if (!curve || curve.virtual_token_reserves === 0n) return 0n;
  return (tokens * curve.virtual_quote_reserves) / curve.virtual_token_reserves;
}

function readEvents(batch: Batch): void {
  // A refused or failed buy never became a round trip: unmark the
  // mint and give the pace counter its slot back.
  for (const fill of batch.fills) {
    if (fill.side === 'buy' && fill.status !== 'filled') {
      const item = launches.get(fill.mint);
      if (item && item.entered) {
        item.entered = false;
        enteredCount -= 1;
      }
    }
  }
  for (const event of batch.events) {
    if (event.event === 'CreateEvent') {
      launchOf(event.mint, event.slot, event.creator);
    } else if (event.event === 'TradeEvent') {
      const item = launchOf(event.mint, event.slot, event.creator);
      if (event.is_buy) {
        if (event.user !== item.creator && event.slot - item.born <= CROWD_SLOTS) {
          item.buyers.add(event.user);
        }
        item.buyLamports += BigInt(event.quote_amount);
      } else {
        item.sellLamports += BigInt(event.quote_amount);
        if (event.user === item.creator) item.creatorSold = true;
      }
    }
  }
}

// Pace toward 20 distinct round trips. The final window is 6 hours;
// if the main lane is clearly behind by these slot marks, the probe
// lane opens. Marks are early enough that probes still finish, and
// cheap enough that a quiet window cannot sink the whole result.
function probeNeeded(slot: number): boolean {
  const elapsed = slot - firstSlot;
  if (elapsed > 20_000 && enteredCount < 8) return true;
  if (elapsed > 42_000 && enteredCount < 15) return true;
  if (elapsed > 70_000 && enteredCount < 22) return true;
  return false;
}

function exits(state: BotState, batch: Batch, orders: OrderInput[]): void {
  for (const [mint, holding] of state.positions) {
    const item = launches.get(mint);
    if (!item || holding.token_amount === 0n) continue;
    const value = spotValue(state, mint, holding.token_amount);
    if (value > item.peakValue) item.peakValue = value;
    const age = batch.slot - item.entrySlot;
    const take = item.probe ? PROBE_TAKE_BPS : TAKE_BPS;
    const stop = item.probe ? PROBE_STOP_BPS : STOP_BPS;
    const hold = item.probe ? PROBE_HOLD : HOLD_SLOTS;
    // Trailing give-back: once well in profit, do not hand it all back.
    const faded =
      item.peakValue > (holding.cost_lamports * 125n) / 100n &&
      value < (item.peakValue * 88n) / 100n;
    const leave =
      item.creatorSold ||
      faded ||
      age >= hold ||
      value * 10_000n >= holding.cost_lamports * (10_000n + take) ||
      value * 10_000n <= holding.cost_lamports * (10_000n - stop);
    if (leave) {
      orders.push({
        side: 'sell',
        mint,
        token_amount: holding.token_amount,
        max_slippage_bps: 2500,
      });
    }
  }
}

function entries(state: BotState, batch: Batch, orders: OrderInput[]): void {
  const probing = probeNeeded(batch.slot);
  while (recent.length > 0) {
    const head = launches.get(recent[0]);
    if (head && batch.slot - head.born <= 32) break;
    recent.shift();
  }
  // Deterministic order: first-seen launch first, as delivered.
  for (const mint of recent) {
    const item = launches.get(mint);
    if (!item) continue;
    if (orders.length >= state.hello.caps.max_orders_per_batch) break;
    if (state.committedPositionCount() + orders.filter((o) => o.side === 'buy').length >= MAX_OPEN) break;
    if (item.entered || item.creatorSold) continue;
    const age = batch.slot - item.born;
    const curve = state.curves.get(mint);
    if (!curve || curve.complete) continue;
    if (curve.virtual_quote_reserves > CHASE_CAP) continue;
    const crowd = item.buyers.size;
    const mainLane = crowd >= CROWD_MIN && age <= CROWD_SLOTS + 2;
    const probeLane =
      probing && crowd >= PROBE_CROWD && age <= 30 && enteredCount < 26;
    if (!mainLane && !probeLane) continue;
    // Sells already outweighing buys in the opening slots is a dump,
    // not a crowd; skip it even when the buyer count looks fine.
    if (item.sellLamports * 2n > item.buyLamports) continue;
    const stake = mainLane ? STAKE : PROBE_STAKE;
    const cap = state.maxBuyLamports(mint);
    const size = stake < cap ? stake : cap;
    if (size < 11_000_000n) continue; // keep every round trip over 0.01 SOL
    if (state.freeCashLamports() < size + SOL / 20n) continue;
    item.entered = true;
    item.probe = !mainLane;
    item.entrySlot = batch.slot;
    enteredCount += 1;
    orders.push({
      side: 'buy',
      mint,
      quote_lamports: size,
      max_slippage_bps: 1800,
    });
  }
}

await runBot({
  onBatch(state: BotState, batch: Batch): OrderInput[] {
    if (firstSlot < 0) firstSlot = batch.slot;
    readEvents(batch);
    const orders: OrderInput[] = [];
    exits(state, batch, orders);
    entries(state, batch, orders);
    return orders.slice(0, state.hello.caps.max_orders_per_batch);
  },
});

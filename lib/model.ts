// Token Launch Radar — the valuation model.
//
// One sealed DefiLlama snapshot in, one ranked board out. The board ranks protocols that record
// no token yet by what a launch would be worth if the protocol's record stayed as it is. It is a
// claim about value, never a prediction that a token will be issued.
//
// The model, in one paragraph. Protocols whose token already trades give the market's own answer
// to "what is a dollar of TVL worth here": for each category, the peer multiple is the median
// market-cap / TVL ratio of that category's trading protocols. A pre-token protocol starts from
// its own TVL times its category's peer multiple, then three adjustments, all from the snapshot's
// own figures: a growth adjustment from the 7-day TVL change, a maturity adjustment from how long
// DefiLlama has tracked it with no token, and a scale adjustment that trusts a large TVL more
// than a small one. A flat launch haircut of 0.80 prices the chance the launch prices below its
// trading peers. No protocol's name is ever read by the model: the same arithmetic scores every
// row, and the trading protocols are shown apart, at the market's values, never ranked by ours.

/** One protocol in the sealed snapshot: exactly the ten fields the input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, stated on the dashboard so a reader can re-run the arithmetic. */
export interface ModelConstants {
  /** A category needs at least this many trading peers before its own median is trusted. */
  peer_min_count: number;
  /** Peer multiples are clamped into this band before they price anything. */
  peer_floor: number;
  peer_cap: number;
  /** The 7-day change is clamped into this band before it moves a value. */
  growth_floor_pct: number;
  growth_cap_pct: number;
  /** How much of the clamped 7-day change passes into value. */
  growth_weight: number;
  /** The growth multiplier itself is clamped into this band. */
  growth_mult_floor: number;
  growth_mult_cap: number;
  /** Maturity runs from maturity_base (brand new) to maturity_base + maturity_span (fully seasoned). */
  maturity_base: number;
  maturity_span: number;
  maturity_days: number;
  /** Age assumed when the snapshot records no listing date. */
  unknown_age_days: number;
  /** Scale runs from scale_base at the snapshot's own floor line to scale_base + scale_span far above it. */
  scale_base: number;
  scale_span: number;
  /** The flat discount for a launch that has not happened yet. */
  launch_haircut: number;
}

export const MODEL: ModelConstants = {
  peer_min_count: 3,
  peer_floor: 0.1,
  peer_cap: 2.5,
  growth_floor_pct: -50,
  growth_cap_pct: 100,
  growth_weight: 0.75,
  growth_mult_floor: 0.45,
  growth_mult_cap: 1.75,
  maturity_base: 0.72,
  maturity_span: 0.28,
  maturity_days: 1460,
  unknown_age_days: 540,
  scale_base: 0.85,
  scale_span: 0.15,
  launch_haircut: 0.8,
};

export const MODEL_VERSION = 'peer-multiple-radar v2';

/** How many early rows (pre-token, below the watchlist floor) the board carries at most. */
export const EARLY_LIMIT = 150;

/** How many already-trading protocols the dashboard's market view carries. */
export const LIVE_LIMIT = 30;

const DAY_MS = 86_400_000;

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Whole days from a protocol's listing date to the snapshot's date; null when either is unusable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / DAY_MS));
}

/** The median of a non-empty list, computed on a sorted copy so runs never differ. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The peer multiples: one market-cap / TVL median per category, from the protocols whose token
 * already trades, plus the global median every thin category falls back to. Both are clamped to
 * the model's band, so one wild peer cannot price a whole category.
 */
export function peerMultiples(snapshot: Snapshot, model: ModelConstants = MODEL): { byCategory: Map<string, number>; global: number } {
  const ratiosByCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    all.push(ratio);
    if (p.category !== null) {
      const list = ratiosByCategory.get(p.category) ?? [];
      list.push(ratio);
      ratiosByCategory.set(p.category, list);
    }
  }
  const global = all.length > 0 ? clamp(median(all), model.peer_floor, model.peer_cap) : 1;
  const byCategory = new Map<string, number>();
  for (const [category, ratios] of ratiosByCategory) {
    if (ratios.length >= model.peer_min_count) byCategory.set(category, clamp(median(ratios), model.peer_floor, model.peer_cap));
  }
  return { byCategory, global };
}

/** The peer multiple one protocol is priced with, and whether it is its category's own. */
function multipleFor(p: SnapshotProtocol, peers: { byCategory: Map<string, number>; global: number }): { multiple: number; own: boolean } {
  if (p.category !== null) {
    const own = peers.byCategory.get(p.category);
    if (own !== undefined) return { multiple: own, own: true };
  }
  return { multiple: peers.global, own: false };
}

/** The full scoring of one protocol: every multiplier the dashboard shows, and the implied value. */
export interface Score {
  implied_value_usd: number;
  peer_multiple: number;
  peer_is_category: boolean;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  scale_multiplier: number;
  age_days: number | null;
}

export function score(p: SnapshotProtocol, asOf: string, peers: { byCategory: Map<string, number>; global: number }, model: ModelConstants = MODEL): Score {
  const { multiple, own } = multipleFor(p, peers);
  const age = ageDays(asOf, p.listed_at);
  const growthPct = p.change_7d === null ? 0 : clamp(p.change_7d, model.growth_floor_pct, model.growth_cap_pct);
  const growthMult = clamp(1 + (growthPct / 100) * model.growth_weight, model.growth_mult_floor, model.growth_mult_cap);
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_base + model.maturity_span * (clamp(ageForModel, 0, model.maturity_days) / model.maturity_days);
  const scaleMult = model.scale_base + model.scale_span * clamp(Math.log10(Math.max(p.tvl_usd, 1) / 5_000_000) / 3, 0, 1);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growthMult * maturityMult * scaleMult * model.launch_haircut));
  return {
    implied_value_usd: implied,
    peer_multiple: round4(multiple),
    peer_is_category: own,
    growth_pct: growthPct,
    growth_multiplier: round4(growthMult),
    maturity_multiplier: round4(maturityMult),
    scale_multiplier: round4(scaleMult),
    age_days: age,
  };
}

/** A protocol records no token when all three token fields are null. */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/**
 * Whether a below-floor protocol may stand on the board as an early find: it records no token and
 * is not a wrapped, staked, bridged or exchange product of something else — the same exclusions
 * the house's watchlist rule states, applied below the floor as well.
 */
export function isEarlyCandidate(p: SnapshotProtocol): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED_NAME.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return false;
  return true;
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  token_status: 'pre-token';
  on_watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    peer_multiple: number;
    peer_is_category: boolean;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    scale_multiplier: number;
    launch_haircut: number;
  };
  farm_steps: string[];
}

/** The dashboard's copy of one row: the board row plus nothing the board does not carry. */
export type RadarRow = BoardRow;

/** An already-trading protocol, shown at the market's own value in the dashboard's market view. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  symbol: string | null;
}

/** Everything the dashboard renders. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  protocols_scanned: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  global_peer_multiple: number;
  rows: RadarRow[];
  live: LiveRow[];
}

function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The ranked board: every watchlist protocol, then the strongest early finds below the floor. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const peers = peerMultiples(snapshot, model);
  const index = bySlug(snapshot.protocols);
  const watchlist = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && p.tvl_usd < snapshot.floor_usd && isEarlyCandidate(p))
    .map((p) => ({ p, s: score(p, snapshot.as_of, peers, model) }))
    .sort((a, b) => b.s.implied_value_usd - a.s.implied_value_usd || (a.p.slug < b.p.slug ? -1 : 1))
    .slice(0, EARLY_LIMIT);
  for (const e of early) chosen.set(e.p.slug, e.p);

  const scored = [...chosen.values()].map((p) => ({ p, s: score(p, snapshot.as_of, peers, model) }));
  scored.sort((a, b) => b.s.implied_value_usd - a.s.implied_value_usd || (a.p.slug < b.p.slug ? -1 : 1));
  return scored.map(({ p, s }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    listed_at: p.listed_at,
    token_status: 'pre-token',
    on_watchlist: watchlist.has(p.slug),
    age_days: s.age_days,
    implied_value_usd: s.implied_value_usd,
    model: {
      peer_multiple: s.peer_multiple,
      peer_is_category: s.peer_is_category,
      growth_pct: s.growth_pct,
      growth_multiplier: s.growth_multiplier,
      maturity_multiplier: s.maturity_multiplier,
      scale_multiplier: s.scale_multiplier,
      launch_haircut: model.launch_haircut,
    },
    farm_steps: farmPlan(p, s.age_days),
  }));
}

/** The trading protocols the market view shows, largest market cap first. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !recordsNoToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_LIMIT)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      symbol: p.symbol,
    }));
}

/** The board and the dashboard's data, from one snapshot and one model. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    protocols_scanned: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.on_watchlist).length,
    live_size: live.length,
    global_peer_multiple: round4(peerMultiples(snapshot, model).global),
    rows: board,
    live,
  };
  return { board, radar };
}

// ------------------------------------------------------------------ farm plans

/** Gas for one transaction on the protocol's first chain: mainnet is dear, rollups are cheap. */
function gasUsd(chain: string): number {
  if (chain === 'Ethereum') return 6;
  if (chain === 'Bitcoin') return 4;
  if (chain === 'Solana') return 1;
  return 2;
}

/** The capital a sensible first position needs, from the protocol's own size. */
function capitalUsd(tvl: number): number {
  if (tvl >= 5_000_000_000) return 300;
  if (tvl >= 1_000_000_000) return 200;
  if (tvl >= 250_000_000) return 120;
  if (tvl >= 50_000_000) return 80;
  return 50;
}

/** How long a position should season, from the protocol's age: younger boards reward patience. */
function holdDays(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 540) return 45;
  return 30;
}

/** The core farming action for a category, in words a reader can act on. */
function coreAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateralized')) return `Supply $${capital} of USDC as collateral to ${n} on ${chain}, then borrow a small amount against it so both sides of the market see the wallet`;
  if (c.includes('dex') || c.includes('swap')) return `Add $${capital} of paired liquidity to ${n}'s busiest pool on ${chain} and leave the LP position untouched while it accrues fees`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit $${capital} of USDC margin on ${n} and trade one small hedged position a week so the account reads as a user, not a deposit`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC across ${n} to ${chain} and put the bridged funds to work in one app on the far side the same day`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('vault')) return `Deposit $${capital} into the largest ${n} vault on ${chain} and keep the vault shares in the same wallet for the whole season`;
  if (c.includes('yield')) return `Deposit $${capital} into ${n}'s main yield position on ${chain} and compound the yield back in once a month`;
  if (c.includes('rwa')) return `Mint $${capital} of ${n}'s tokenised real-world asset position on ${chain} and hold it past the first two monthly distributions`;
  if (c.includes('stablecoin') || c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${n} on ${chain} and route one payment a week through it`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${n} on ${chain} for a position you actually hold and keep the policy to expiry`;
  if (c.includes('prediction')) return `Fund $${capital} on ${n} and take small positions in three liquid markets so the account has a real trading record`;
  if (c.includes('gaming') || c.includes('nft')) return `Spend up to $${capital} inside ${n} on ${chain} on the items its regular players buy, and play short sessions across several weeks`;
  return `Deposit $${capital} of USDC into ${n} on ${chain} through its own app and keep the position open rather than round-tripping it`;
}

/**
 * One protocol's farm plan: six steps, each an action with its cost and its time, every figure
 * drawn from the protocol's own record — its first chain's gas, its size's capital, its age's
 * holding period. The same generator writes every row's plan; no name is special-cased.
 */
export function farmPlan(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const gas = gasUsd(chain);
  const capital = capitalUsd(p.tvl_usd);
  const hold = holdDays(age);
  const weekly = Math.max(1, gas);
  const steps = [
    `Open a fresh wallet for ${p.name} alone and fund it with the position capital plus gas; an isolated wallet keeps one protocol's snapshot from tangling with another's. Cost: about $${gas} of gas to fund and approve. Time: 10 minutes.`,
    `${coreAction(p, capital, chain)}. Cost: $${capital} of position capital plus about $${gas * 2} of gas. Time: 20 minutes to set up.`,
    `Repeat one small qualifying action every week — a deposit top-up, a borrow, a swap or a claim through the protocol's own app — so the wallet shows a pattern of use, not one visit. Cost: about $${weekly} of gas a week. Time: 10 minutes a week.`,
    `Hold the position for at least ${hold} days without withdrawing below the starting amount, so the activity spans more than one of the protocol's own snapshots. Cost: the $${capital} stays deployed and cannot be used elsewhere. Time: ${hold} days.`,
    `Check the protocol's own announcements page once a week for a points program, a season or a snapshot date, and follow only links that page publishes. Cost: nothing to check, and never pay anyone to claim for you. Time: 5 minutes a week.`,
    `Keep a farm log for this wallet — dates, amounts and transaction hashes for every step — so the position can be repeated next season or unwound in one sitting. Cost: nothing but the log itself. Time: 5 minutes after each action.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

// ------------------------------------------------------------------ validation

/** Why this snapshot cannot be scored, thrown as an error the caller prints. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** Parse and validate a snapshot file's text. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string' || o.source.length === 0) throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`protocol ${i} lacks a slug, a name or a TVL`);
    }
    const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
    const str = (x: unknown): string | null => (typeof x === 'string' ? x : null);
    return {
      slug: p.slug,
      name: p.name,
      category: str(p.category),
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: num(p.change_7d),
      mcap_usd: num(p.mcap_usd),
      listed_at: str(p.listed_at),
      gecko_id: str(p.gecko_id),
      symbol: str(p.symbol),
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board fails the gate, or null when it passes: coverage, ranks, order, values, farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const seen = new Set<string>();
  for (const r of board) {
    if (seen.has(r.slug)) return `slug ${r.slug} appears twice`;
    seen.add(r.slug);
  }
  const missing = snapshot.watchlist.filter((s) => !seen.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < byRank.length; i++) {
    if (byRank[i]!.rank !== i + 1) return `rank ${i + 1} is held by ${byRank[i]!.slug} with rank ${byRank[i]!.rank}`;
    if (i > 0 && byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `rank ${i + 1} outvalues rank ${i}`;
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'every row carries the same implied value';
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
}

/** The dashboard's data as one script: window.RADAR, no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

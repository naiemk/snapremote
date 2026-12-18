import { divRoundHalfEven, exponent } from "@snapremote/money";

export interface MarginInput {
  priceMinor: bigint;
  currency: string;
  /** Sum of qty * unitCostIrr over all items; null when any item has no cost. */
  costIrr: bigint | null;
  /** IRR rials per one major unit of `currency`; null when not configured. */
  fxIrrPerMajor: bigint | null;
  floorBps: number;
}
export interface MarginResult {
  costMinor: bigint | null;
  marginMinor: bigint | null;
  marginBps: number | null;
  belowFloor: boolean | null;
}

/** Projected margin of a package: price minus vendor cost converted from IRR at the configured rate. */
export function projectMargin(i: MarginInput): MarginResult {
  if (i.costIrr === null || i.fxIrrPerMajor === null || i.fxIrrPerMajor <= 0n) return { costMinor: null, marginMinor: null, marginBps: null, belowFloor: null };
  const costMinor = divRoundHalfEven(i.costIrr * 10n ** BigInt(exponent(i.currency)), i.fxIrrPerMajor);
  const marginMinor = i.priceMinor - costMinor;
  const marginBps = i.priceMinor > 0n ? Number(divRoundHalfEven(marginMinor * 10000n, i.priceMinor)) : 0;
  return { costMinor, marginMinor, marginBps, belowFloor: marginBps < i.floorBps };
}

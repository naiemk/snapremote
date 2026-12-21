let max = 50_000n;
/** Largest single wallet top-up in minor units (WALLET_TOPUP_MAX_MINOR). Set by buildApp. */
export function configureWalletTopupMax(minor: number | bigint): void {
  max = BigInt(minor);
}
export function walletTopupMax(): bigint {
  return max;
}

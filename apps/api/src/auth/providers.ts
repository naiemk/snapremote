/** Which optional buyer sign-in providers this process enabled; set once by buildApp, read by the public auth-config route. */
let enabled = { google: false };

export function configureAuthProviders(p: { google: boolean }): void {
  enabled = p;
}

export function googleEnabled(): boolean {
  return enabled.google;
}

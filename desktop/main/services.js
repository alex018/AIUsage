// What the desktop app needs to know about each service beyond the shared PROVIDERS list (app/shared/providers.js):
// where to sign in and which cookie exists only while signed in. Same values as the Android app (Providers.kt).
export const SIGN_IN = {
  claude: { loginUrl: "https://claude.ai/login", cookieUrl: "https://claude.ai", isSignInCookie: name => name === "sessionKey" },
  codex: { loginUrl: "https://chatgpt.com/auth/login", cookieUrl: "https://chatgpt.com", isSignInCookie: name => name.includes("session-token") },
  gemini: { loginUrl: "https://gemini.google.com/app", cookieUrl: "https://gemini.google.com", isSignInCookie: name => name === "__Secure-1PSID" },
  antigravity: { loginUrl: "https://antigravity.google.com/", cookieUrl: "https://antigravity.google.com", isSignInCookie: name => name === "__Secure-1PSID" },
};

/** Every account has its own browser storage (cookies, local storage), like a separate browser profile. */
export const partitionFor = accountId => `persist:aiusage-${String(accountId).replace(/[^a-z0-9]/gi, "-")}`;

/** Sign-in pages: while the site window is on one of these, the account is not signed in yet. */
export function onSignInPage(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return /^(?:accounts\.google\.com|auth\.openai\.com|auth0\.openai\.com|appleid\.apple\.com|login\.microsoftonline\.com)$/.test(url.hostname)
      || /^\/(?:login|auth|magic-link|signin|sign-in)(?:\/|$)/.test(url.pathname);
  } catch {
    return false;
  }
}

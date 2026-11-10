// Runs once when the server starts: checks the setup is safe, then begins the background routines (inbox agent, payments, reports).
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if ((process.env.SESSION_SECRET ?? "").length < 32) {
      console.error("\n  Pearl OS will not start: SESSION_SECRET is missing or shorter than 32 characters.\n  Generate one with: openssl rand -hex 32\n");
      process.exit(1);
    }
    if (process.env.PEARL_ALLOW_PRIVATE_FETCH === "1" || process.env.PEARL_SEARCH_BASE || process.env.PEARL_STT_BASE)
      console.warn("\n  WARNING: test-only settings are on (PEARL_ALLOW_PRIVATE_FETCH, PEARL_SEARCH_BASE or PEARL_STT_BASE). Remove them on a real server: they switch off network protections.\n");
    if (process.env.APP_URL && !process.env.APP_URL.startsWith("https") && !/localhost|127\.0\.0\.1/.test(process.env.APP_URL))
      console.warn("\n  WARNING: APP_URL is not https. Sign in cookies can be read on the network. Put the app behind HTTPS (the included Caddy setup does this).\n");
    const { startScheduler } = await import("./lib/routines");
    startScheduler();
  }
}

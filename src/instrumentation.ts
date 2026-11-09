// Runs once when the server starts: begins the background routines (inbox agent, payments, reports).
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startScheduler } = await import("./lib/routines");
    startScheduler();
  }
}

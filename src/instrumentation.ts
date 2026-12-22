/** Runs once when the server starts, so that work interrupted by a restart continues without waiting for a visitor. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { start } = await import("./server/app");
    start();
  }
}

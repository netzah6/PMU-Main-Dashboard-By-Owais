/* GHL takes 100 calls per 10 seconds per account. When our own jobs use them
   up, it answers 429 ("too many requests") for a moment. The artist page then
   waits and asks again, instead of leaving the artist to the half-hour retry
   (measured 01/02/2027: refusals come in short waves, up to about a minute).
   A 429 means GHL did nothing, so asking again can never save twice. */

export const WAITS_MS = [3000, 6000, 11000];

/** One waiter per save: its calls share the same waits, so a save never waits
    more than 20 seconds in all. Any other answer goes back at once. */
export function waiter429(waits: number[] = WAITS_MS, sleep: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms))) {
  const left = [...waits];
  return async (call: () => Promise<Response>): Promise<Response> => {
    let r = await call();
    while (r.status === 429 && left.length) {
      await sleep(left.shift()!);
      r = await call();
    }
    return r;
  };
}

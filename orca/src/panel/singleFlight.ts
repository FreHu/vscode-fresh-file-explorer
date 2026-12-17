/**
 * Runs `load` at most once at a time; a call while one runs queues a single rerun, so a burst of
 * file events costs two git reads, not one per event. The rerun keeps the argument of the call
 * that queued it last.
 */
export function singleFlight<T>(load: (arg: T) => Promise<void>): (arg: T) => Promise<void> {
  let running: Promise<void> | undefined
  let queued: { arg: T } | undefined
  const run = (arg: T): Promise<void> => {
    if (running) {
      queued = { arg }
      return running
    }
    running = load(arg).finally(() => {
      running = undefined
      if (queued) {
        const next = queued
        queued = undefined
        void run(next.arg)
      }
    })
    return running
  }
  return run
}

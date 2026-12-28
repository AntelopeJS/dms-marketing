/**
 * How much of the time `work` takes the event loop is held in one go, from 0
 * to 1.
 * @param {() => Promise<unknown>} work
 */
async function longestHold(work) {
  const start = performance.now();
  let last = start;
  let longest = 0;
  const tick = () => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  };
  const timer = setInterval(tick, 5);
  try {
    await work();
  } finally {
    clearInterval(timer);
  }
  tick();
  return longest / (last - start);
}

module.exports = { longestHold };

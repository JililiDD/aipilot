const elapsed = (from, to) => Math.round((to - from) * 1000) / 1000;

// Sum the union within each category. A test may also be a tool; categories never add to wall time.
function interval() {
  const active = new Set();
  let since;
  let total = null;
  let valid = true;
  return {
    start(id, time) {
      if (!active.size) since = time;
      active.add(id);
    },
    end(id, time) {
      if (!active.delete(id)) valid = false;
      else if (!active.size) total = (total ?? 0) + time - since;
    },
    duration: () => valid && !active.size && total !== null ? elapsed(0, total) : null,
  };
}

function observeHost(now) {
  const start = now();
  const tools = interval();
  const tests = interval();
  const waits = interval();
  const retries = new Set();
  const rounds = new Set();
  let firstResponseMs = null;
  let firstEditMs = null;
  let verified = false;
  function observe(type, id) {
    const time = now();
    switch (type) {
      case 'response': firstResponseMs ??= elapsed(start, time); break;
      case 'edit': firstEditMs ??= elapsed(start, time); verified = false; break;
      case 'tool-start': tools.start(id, time); break;
      case 'tool-end': tools.end(id, time); break;
      case 'test-start': tests.start(id, time); break;
      case 'test-end': tests.end(id, time); break;
      case 'verified': verified = true; break;
      case 'wait-start': waits.start(id, time); break;
      case 'wait-end': waits.end(id, time); break;
      case 'retry': retries.add(id); break;
      case 'review': rounds.add(id); break;
      default: throw new Error('Unknown observation');
    }
  }
  function finish() {
    return {
      hostMs: elapsed(start, now()), firstResponseMs, firstEditMs,
      toolMs: tools.duration(), testMs: tests.duration(), userWaitMs: waits.duration(),
      retries: retries.size || null, reviewRounds: rounds.size || null, verified, stage: 'shared/unknown',
    };
  }
  return { observe, finish };
}

module.exports = { elapsed, observeHost };

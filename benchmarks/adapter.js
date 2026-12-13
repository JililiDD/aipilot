const { eventStream } = require('./events');
const { elapsed } = require('./timing');

// The caller must explicitly supply a transport. There is no child-process fallback.
async function execute(run, spec, { start, observe, answers, timeoutMs, signal, monitor, now = () => performance.now() }) {
  if (typeof start !== 'function') throw new Error('Live execution disabled');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) throw new Error('Invalid timeout');
  const controller = new AbortController();
  const began = now();
  const transport = { stdoutBytes: 0, events: 0, firstByteMs: null, lastEventMs: null };
  const stream = eventStream(run, spec.requested, observe, event => {
    if (controller.signal.aborted) return false;
    transport.events++;
    transport.lastEventMs = elapsed(began, now());
    const reason = monitor?.accept(event, observe);
    if (reason === 'unexpected-child') monitor.evidence.childUsage = 'partial';
    if (reason) stop(reason);
    return !controller.signal.aborted;
  });
  const deadline = began + timeoutMs;
  let failure;
  function stop(reason) {
    if (controller.signal.aborted) return;
    failure = reason;
    controller.abort();
  }
  const interruption = new Promise(resolve => controller.signal.addEventListener('abort', () => resolve(null), { once: true }));
  const cancel = () => stop('cancelled');
  const timer = setTimeout(() => stop('timeout'), timeoutMs);
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  const io = {
    signal: controller.signal,
    write(chunk) {
      if (controller.signal.aborted) return;
      if (now() >= deadline) return stop('timeout');
      try {
        transport.stdoutBytes += Buffer.byteLength(chunk);
        if (transport.stdoutBytes) transport.firstByteMs ??= elapsed(began, now());
        stream.write(chunk);
      } catch { stop('malformed-stream'); }
    },
    observe,
    ask(question) {
      if (typeof question === 'string' && Object.hasOwn(answers, question)) return answers[question];
      stop('unscripted-question');
      return null;
    },
  };
  try {
    const started = Promise.resolve().then(() => controller.signal.aborted ? null : start(spec, io));
    const result = await Promise.race([interruption, started.catch(() => stop('process-error'))]);
    if (now() >= deadline) stop('timeout');
    const { metrics, reply } = stream.finish(monitor?.evidence ?? result?.evidence);
    if (monitor) {
      metrics.transport = transport;
      monitor.finish(metrics);
    }
    const issue = failure ?? (result?.exitCode === 0 ? null : 'abnormal-exit');
    if (issue && !metrics.issues.includes(issue)) metrics.issues.push(issue);
    return { metrics, reply };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    controller.abort();
  }
}

module.exports = { execute };

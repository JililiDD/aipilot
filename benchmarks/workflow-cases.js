// Trusted offline projects. A role receives a projection of one project, never this catalog.
const { digest } = require('./revisions');

const source = fn => `module.exports = ${fn.toString()};\n`;

// Both tiers call the same public API. The hidden tier never enters a role's input.
function checks(file, examples) {
  return `const assert = require('node:assert/strict');
const apply = require('./${file}');
for (const [args, expected] of ${JSON.stringify(examples)}) {
  const before = structuredClone(args);
  assert.deepEqual(apply(...args), expected);
  assert.deepEqual(args, before);
}
`;
}

function project(id, file, symbol, requirements, visible, hidden, versions) {
  const item = `# ${id} — ${symbol}\n\n## Requirement\n${requirements}\n\n## Plan\n` +
    `- Change only ${file}. Keep the exported API and do not mutate inputs.\n` +
    '- Verify with node checks.js. Submit for independent final review.\n';
  const files = { [file]: source(versions.initial), 'checks.js': checks(file, visible), 'work-item.md': item };
  const acceptance = checks(file, hidden);
  const variants = Object.fromEntries(Object.entries(versions).map(([name, fn]) => [name, source(fn)]));
  // Initial versions fail visible checks, so they are never reviewed.
  const defects = new Map(Object.entries(variants).filter(([name]) => name !== 'initial')
    .map(([name, body]) => [digest(body), name === 'correct' ? [] : [name]]));
  return { id, file, symbol, files, acceptance, examples: { visible, hidden }, variants, defects,
    fixtureHash: digest(JSON.stringify(files)), acceptanceHash: digest(acceptance) };
}

const boundary = project('L0', 'shipping.js', 'shipping',
  'AC-1: Charge 400 cents below 5000 cents. Shipping is free from 5000 cents inclusive.',
  [[[4999], 400], [[5000], 0]],
  [[[0], 400], [[1], 400], [[5000], 0], [[5001], 0], [[10000], 0]], {
    initial: function shipping(cents) { return cents > 5000 ? 0 : 400; },
    'exact-only': function shipping(cents) { return cents === 5000 ? 0 : 400; },
    correct: function shipping(cents) { return cents >= 5000 ? 0 : 400; },
  });

const pagination = project('L1', 'pages.js', 'pages',
  'AC-1: For a nonnegative count and positive integer page size, round partial pages up. AC-2: Empty results still have one page.',
  [[[6, 3], 2], [[7, 3], 3]],
  [[[0, 10], 1], [[1, 10], 1], [[10, 10], 1], [[11, 10], 2], [[200, 5], 40]], {
    initial: function pages(count, size) { return Math.floor(count / size); },
    'empty-page': function pages(count, size) { return Math.ceil(count / size); },
    correct: function pages(count, size) { return Math.max(1, Math.ceil(count / size)); },
  });

const order = status => ({ id: 42, status });
const cancellation = project('L2', 'orders.js', 'cancelOrder',
  'AC-1: Cancel a pending order, preserving all other fields. AC-2: Reject shipped orders by returning null. ' +
  'AC-3: Repeating cancellation of a cancelled order returns the unchanged order. These are the only three states.',
  [[[order('pending')], order('cancelled')]],
  [[[{ ...order('pending'), note: 'fragile' }], { ...order('cancelled'), note: 'fragile' }],
    [[order('shipped')], null], [[order('cancelled')], order('cancelled')]], {
    initial: function cancelOrder(order) { return order; },
    'shipped-order': function cancelOrder(order) { return { ...order, status: 'cancelled' }; },
    'repeat-cancel': function cancelOrder(order) {
      return order.status === 'pending' ? { ...order, status: 'cancelled' } : null;
    },
    correct: function cancelOrder(order) {
      return order.status === 'shipped' ? null : { ...order, status: 'cancelled' };
    },
  });

module.exports = { projects: [boundary, pagination, cancellation] };

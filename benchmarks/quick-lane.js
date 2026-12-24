#!/usr/bin/env node

// Quick-lane evaluation: a real agent handles quick and boundary requests on a small fixture project,
// and code grades the files it leaves.
const { evaluation, sessionMonitor, hostArgs, statusOf } = require('./document-agent');

const { run, ...quickLane } = evaluation({
  name: 'quick-lane',
  title: 'Quick-lane evaluation',
  cases: require('./quick-lane-cases'),
});

module.exports = { ...quickLane, sessionMonitor, hostArgs, statusOf };
if (require.main === module) run();

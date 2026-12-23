#!/usr/bin/env node

// Merge-back evaluation: a real agent finishes a work-item of a small fixture project, and code grades the files it leaves.
const { evaluation, sessionMonitor, hostArgs, statusOf } = require('./document-agent');

const { run, ...mergeBack } = evaluation({ name: 'merge-back', title: 'Merge-back evaluation', cases: require('./merge-back-cases') });

module.exports = { ...mergeBack, sessionMonitor, hostArgs, statusOf };
if (require.main === module) run();

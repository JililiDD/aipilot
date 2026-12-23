#!/usr/bin/env node

// Memory evaluation: a real agent writes, archives and cleans up the memory of a small fixture project, and code grades the files it leaves.
const { evaluation } = require('./document-agent');

const { run, ...memory } = evaluation({ name: 'memory', title: 'Memory evaluation', cases: require('./memory-cases') });

module.exports = memory;
if (require.main === module) run();

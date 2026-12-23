#!/usr/bin/env node

// Prints the next unused criterion numbers of a documents root, and finds duplicate IDs in its specs (constitution §7, IDs).
// A number counts as used when any Markdown file names it, so the ID of a removed criterion stays used:
// the work-item that removed it, or CHANGELOG.md, still names it.
// Prints each ID that one spec defines twice as <file>:<line>: <reason> and exits 1; otherwise exits 0.

const fs = require('fs');
const path = require('path');

const documentsRoot = process.argv[2];
if (!documentsRoot || process.argv.length > 3) {
  console.error('check-ids: usage: node check-ids.js <documents root>');
  process.exit(1);
}

const SPECS = ['product-spec.md', 'design-spec.md'];
const CRITERION_ID = /(?<![A-Za-z0-9-])(AC|R|D)-(\d+)(?![A-Za-z0-9-])/g;
// A definition is a list item that opens with its bold ID, such as "- **D-4 (Concept Anchor):** ...".
const DEFINITION = /^\s*[-*+]\s+\*\*([A-Z]+-\d+)(?:\s*\([^*]*\))?:?\*\*/;

function markdownFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return markdownFiles(entryPath);
    return entry.name.endsWith('.md') ? [entryPath] : [];
  });
}

const highest = { AC: 0, D: 0 };
let duplicateCount = 0;
try {
  for (const file of markdownFiles(documentsRoot)) {
    for (const [, prefix, number] of fs.readFileSync(file, 'utf8').matchAll(CRITERION_ID)) {
      highest[prefix] = Math.max(highest[prefix] || 0, Number(number));
    }
  }
  for (const spec of SPECS) {
    const file = path.join(documentsRoot, spec);
    if (!fs.existsSync(file)) continue;
    const firstLines = new Map();
    fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, index) => {
      const definition = line.match(DEFINITION);
      if (!definition) return;
      const id = definition[1];
      if (firstLines.has(id)) {
        duplicateCount += 1;
        console.log(`${file}:${index + 1}: ${id} is already defined at line ${firstLines.get(id)}.`);
      } else {
        firstLines.set(id, index + 1);
      }
    });
  }
} catch (error) {
  console.error(`check-ids: cannot read ${documentsRoot}: ${error.message}`);
  process.exit(1);
}

console.log(`check-ids: next unused: ${Object.keys(highest).map((prefix) => `${prefix}-${highest[prefix] + 1}`).join(', ')}`);
if (duplicateCount > 0) {
  console.log(`check-ids: ${duplicateCount} duplicate ID(s).`);
  process.exit(1);
}

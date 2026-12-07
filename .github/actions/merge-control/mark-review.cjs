#!/usr/bin/env node
// Use only when a functional change touches presentation-exempt files alone.
const { mkdirSync, writeFileSync } = require('node:fs')
const { randomUUID } = require('node:crypto')
const [pr, ...words] = process.argv.slice(2)
const reason = words.join(' ').trim()
if (!/^[1-9][0-9]*$/.test(pr || '') || reason.length < 20) {
  console.error('Usage: node mark-review.cjs PR_NUMBER reason of at least twenty characters')
  process.exit(1)
}
mkdirSync('.github/merge-review-required', { recursive: true })
const path = `.github/merge-review-required/${pr}.json`
writeFileSync(path, JSON.stringify({ version: 1, reason, nonce: randomUUID() }, null, 2) + '\n')
console.log(`Commit ${path}, then obtain a non-author named-owner review on the new head.`)

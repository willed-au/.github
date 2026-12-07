const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createControl } = require('../core.cjs')
const policy = require('../policy.json')
const c = createControl(policy)
const candidate = { repository: policy.repository, pr: 12, author: 74408694, head: '1'.repeat(40), base: '2'.repeat(40), baseRef: policy.branches[0], merge: '3'.repeat(40) }
const paths = policy.ordinaryPaths
const native = patterns => [{ type: 'pull_request', parameters: { dismiss_stale_reviews_on_push: true, required_reviewers: [{ minimum_approvals: 1, reviewer: { id: policy.ownerTeamId, type: 'Team' }, file_patterns: patterns }] } }]
test('actual protected policy permits ordinary work and retains current native review', async () => {
  const path = paths.includes('README.md') ? 'README.md' : 'profile/README.md'
  const files = [{ path, status: 'M', before: 'Old introduction.', after: 'A clearer project introduction.' }]
  const classification = await c.classify(files)
  assert.equal(classification.lane, 'ordinary')
  c.validateNativeReview(native(['**', ...paths.map(p => '!' + p)]), files, 12, classification)
  c.validateNativeReview(native(['**']), files, 12, classification)
  assert.throws(() => c.validateNativeReview(native(['**', '!**']), files, 12, classification))
  const sensitive = await c.classify([...files, { path: '.github/actions/merge-control/risk.cjs', status: 'M', before: 'old', after: 'new' }])
  assert.equal(sensitive.lane, 'review-required')
  assert.throws(() => c.validateReview([], candidate, sensitive))
  c.validateReview([], candidate, classification)
  const comment = c.acceptanceText(candidate, 5, 1) + '\nRisk: ordinary\nReason: A reversible wording clarification with no material sensitive effect.\nEvidence: Synthetic entry-point checks and required CI passed.\nLimits: No production deployment or live customer journey was exercised.\nRollback: Revert the commit to restore the previous wording.\nSensitive effects: none.'
  const approval = { state: 'approved', user: { id: candidate.author, login: 'ryan-voitiskis', type: 'User' }, environments: [{ name: 'software-merge-acceptance' }], comment }
  assert.equal(c.validateAcceptance([approval], candidate, 5, 1, classification).assessment.Risk, 'ordinary')
  assert.throws(() => c.validateAcceptance([approval], candidate, 5, 1, sensitive))
  assert.throws(() => c.validateAcceptance([{ ...approval, comment: c.acceptanceText(candidate, 5, 1) + ' generic approval with no assessment' }], candidate, 5, 1, classification))
})

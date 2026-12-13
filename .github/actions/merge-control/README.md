# Ordinary changes and focused merge checks

Ordinary, reversible work can be accepted and merged by Ryan, Gaille, Richard or Jan without a second person's approval. This includes display/layout/accessibility, ordinary copy and error messages, local display interactions, formatting helpers, non-sensitive documentation and static images within the eligible areas below. It is not restricted to preselected components or spacing edits.

Eligible areas: profile/**.

Routine instruction edits are also eligible at `AGENTS.md`, `CLAUDE.md`. Directory patterns alone never qualify an instruction file. Deletions, blank replacements and detected changes to safeguards require review. The wording check is conservative and incomplete. Assess the full diff, including changes to what an agent can do. Any material change to permissions, approvals, data handling or release controls, and any uncertainty, requires independent review.

The independently pinned policy imposes a sensitive floor. Identity/access, money/prices, customer-data access or mutations, deletion/export/sharing, legal material, significant availability, infrastructure and safeguards require current non-author review. Repository-specific protected areas: the common sensitive floor. Mixed or uncertain changes use that route. Passing the classifier means eligible for the owner's assessment, not proof that code is harmless.

1. Open a PR and run the required focused CI. Inspect the full diff and demonstrate the changed behaviour with proportionate evidence.
2. Read the Focused merge plan. In Actions, Review deployments, select software-merge-acceptance. Copy its exact head/base/run statement and complete Risk, Reason, Evidence, Limits and Rollback. For ordinary work explicitly state `Sensitive effects: none.` after assessing the actual effect. An agent may record an authorised owner's decision and must disclose that attribution; it must not invent a personal review.
3. Sensitive, mixed or uncertain work needs an exact-head approval from a different named owner. If all changed paths are normally eligible, also add the fresh `.github/merge-review-required/PR.json` marker using mark-review.cjs. That makes the native review requirement remain live after CI. Owner wording cannot waive the protected sensitive floor.
4. Merge only when the required trusted workflow and existing checks pass. The named-owner PR bypass belongs only to the owner restriction; it does not waive the separate checks or sensitive-review requirement. Production deployment remains separately authorised.

The workflow and controller come from immutable revisions in this repository. Candidate code cannot change its own policy. Evidence binds the repository, head, base, tested merge, run/attempt, named owner and review. Artifacts retain 90 days; the PR receipt has no automatic Actions expiry. Keep the source branch while referenced by a ruleset.

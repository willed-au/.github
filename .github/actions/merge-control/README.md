# Focused merge control

This same-repository control is selected by an organisation ruleset pinned to an immutable workflow revision. Its executable source is pinned separately. Application CI checks out only the candidate; privileged acceptance reads candidate Git objects as data.

Target branches: main. Named owners: Ryan, Gaille, Richard and Jan. A named owner records candidate-specific evidence and limitations in the software-merge-acceptance environment. Existing checks still apply.

Ordinary exceptions: none; changes in this repository require review. Only unchanged parsed structure with approved static spacing and typography classes qualifies. All functional, mixed, unknown, policy and control changes require current non-author named-owner review. Native team review keeps that requirement live after CI. Functional changes solely inside an exempt file also add a fresh .github/merge-review-required/PR.json marker using mark-review.cjs.

Artifacts: 90 days. The successful acceptance receipt is also posted to the PR without an automatic Actions retention expiry. GitHub caps public-repository Actions artifacts at 90 days; the PR receipt is the durable copy.

Future control changes need a separately reviewed source revision and ruleset pin update. Retain the source branch while a ruleset references it. No workflow here authorises production deployment or legal-content approval.

# GitHub Issue Handoff Verification

This checklist verifies the administrator-to-engineering handoff without exposing credentials.

## Deployment prerequisite

- Add the repository Actions secret `GITHUB_ISSUES_TOKEN` with the minimum required permission: Issues read and write for this repository only.
- The deployment workflow copies this optional secret into the `trading-aggregation-v2` Cloudflare Worker secret store when present.
- Never put the token in source code, issue bodies, screenshots, logs, or chat messages.

## End-to-end check

1. Confirm the `Deploy main site to Cloudflare Workers` workflow completes after the repository secret is configured.
2. In the deployment job logs, confirm the optional GitHub Issues secret configuration step completed. Do not print or reveal the secret value.
3. Sign in to the website with an active administrator account and open `/admin/copilot`.
4. Generate a fresh site-quality review report.
5. Use **Send to ChatGPT engineering collaborator (GitHub)** to create the handoff issue.
6. Confirm the issue appears in `jason33333333/trading-aggregation-v2` with the report timestamp, scope, coverage, and the safety notice.
7. The engineering operator reviews the issue, verifies claims against repository/database evidence, implements only approved safe changes, and reports tests/build/deploy evidence in the issue.

## Safety and scope

- A successful deployment alone does not prove the secret exists or that issue creation works.
- A health check alone does not prove the GitHub handoff works.
- AI-generated reports are untrusted findings, not facts or authorization to publish content.
- Public allegations, moderation decisions, destructive database changes, and credential/permission changes remain subject to human approval.

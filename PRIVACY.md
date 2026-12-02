# Asset Gate privacy policy

Last updated: 2 December 2026

Asset Gate is an Atlassian Forge app for Jira, published by Victor Solano (Solano Technical). This policy explains what data the app handles.

## What the app processes

- **3D files attached to Jira work items** (`.glb` and `.gltf`). The app downloads these attachments inside Atlassian's Forge platform to validate them. The files are not copied anywhere else and are not kept after the check.
- **Validation reports.** For each checked attachment, the app stores a technical report (triangle counts, texture sizes, validator messages, the budget used) in Forge storage on your Atlassian site. It also stores a short summary (verdict and file names) as a Jira issue property, so JQL searches can find blocked work items.
- **Project budgets** that project administrators set, stored in Forge storage.

## What the app does not do

- It does not send any data outside Atlassian. The app makes no external network requests ("Runs on Atlassian").
- It does not store personal data. Reports contain no user names, emails or account IDs.
- It does not use your data to train models. The Rovo agent "Tech Art Reviewer" runs on Atlassian Rovo under your organization's Rovo settings and only reads the reports described above.

## Retention and deletion

When an attachment is deleted, its report is deleted by the sync that the deletion triggers. When a work item is deleted, all of its reports are deleted. Uninstalling the app removes its Forge storage according to Atlassian's Forge data lifecycle. The issue property remains on work items until you delete those items.

## Contact

Open an issue at https://github.com/vsolano9/asset-gate/issues.

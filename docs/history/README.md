# Historical Records

> **Status:** Archive index
> **Last reviewed:** 2026-10-16

These records preserve decisions and provenance. They are not current runbooks, task lists, price sheets, or proof of live deployment.

| Record | Contents |
|---|---|
| [Note conflict merge assessment](2026-12-04-note-conflict-merge.md) | Test-only trial of three-way Markdown merges with `node-diff3` |
| [October 2026 domain audit](2026-10-06-domain-audit.md) | 18-domain audit: headline fixes, the `permanentlyDeleteNotes` production bug, how it landed on `dev` on 2026-10-16, what was dropped, and the decisions still open |
| [Sentry local verification](sentry-verification-2026-10-08.md) | Local evidence that browser, server and worker errors reach Sentry with mapped stacks; not a production rollout |
| [Architecture history](2026-10-06-architecture-history.md) | Short sequence of infrastructure eras and lessons (formerly `architecture-evolution.md`) |
| [Retired growth analytics](2026-10-04-growth-analytics-retired.md) | The acquisition and activation analytics design replaced by anonymous usage counts |
| [First-use HCI follow-up](2026-09-24-hci-first-use-followup.md) | September first-use changes and two unconfirmed incident causes |
| [File-tree coordination review](2026-09-15-file-tree-coordination-review.md) | Investigation and plan that led to the current [file-tree coordination](../engineering/file-tree-coordination.md) |
| [Milkdown migration handover](2026-07-15-markdown-editor-migration-handover.md) | Requirements and release gates for replacing the CodeMirror editor; shipped |
| [Milkdown spike report](2026-07-15-markdown-editor-spike-report.md) | Spike evidence behind the editor switch |
| [July performance audit](performance-audit-2026-07-14.md) | Dated performance findings and the first remediation pass |
| [Handovers](handovers.md) | Durable outcomes and remaining gaps from completed 2026 handovers |
| [Implementation records](implementation-records.md) | Consolidated plans/specs and their verified completion gaps |
| [April import optimisation](import-optimization-2026-04-01.md) | Dated AWS-era deployment evidence retained after the live stack changed |
| [Canvas export CLI handoff](canvas-export-cli-handoff.md) | Unbuilt, scoped CLI design based on the in-app exporter |
| [March project report](project-report-2026-03-30.md) | University-project evidence report frozen in time |
| [`SRS.tex`](coursework/SRS.tex) / [`SRS.pdf`](coursework/SRS.pdf) | Formal university requirements artifact from the earlier AWS-hosted phase |
| [CT216 report](coursework/report.tex) ([PDF](coursework/report.pdf)) | Submitted university project report, with its [screenshots](coursework/screenshots/) and July 2026 [Mermaid diagrams](coursework/diagrams/) |
| [November 2026 review fix plan](2026-11-12-review-fix-plan.md) | Findings of the November 2026 code and security review, shipped in #719. Its deferred items and access matrix are still useful context |

For current information, return to the [documentation index](../README.md).

## 2026 documentation consolidation map

The pre-consolidation files remain recoverable from Git history (tree
`3bb62096`). This map helps resolve old bookmarks and references:

| Previous path or group | Current owner |
|---|---|
| `docs/ROADMAP.md` | [`product/roadmap.md`](../product/roadmap.md) |
| `docs/LANDING_PAGE_PIVOT.md` | [`product/positioning.md`](../product/positioning.md) |
| `docs/PRICING.md` | [`product/pricing.md`](../product/pricing.md) |
| `docs/CANVAS_IMPORT_PRICING_REPORT.md` | [`research/2026-06-14-canvas-import-costs.md`](../research/2026-06-14-canvas-import-costs.md) |
| `docs/GROWTH_FUNNEL.md` and the July GEO handover | [`2026-10-04-growth-analytics-retired.md`](2026-10-04-growth-analytics-retired.md) and [`engineering/agent-compatibility.md`](../engineering/agent-compatibility.md) |
| `docs/LAUNCH_CHECKLIST.md` | [`product/launch-checklist.md`](../product/launch-checklist.md) |
| `docs/COMPANY_FORMATION_AND_LAUNCH_ADMIN.md` | [`product/company-admin.md`](../product/company-admin.md) |
| `docs/PAYMENT_PROCESSOR_DECISION.md` | [`decisions/2026-06-11-payment-processor.md`](../decisions/2026-06-11-payment-processor.md) |
| `docs/AI_AGENT_COMPATIBILITY.md` | [`engineering/agent-compatibility.md`](../engineering/agent-compatibility.md) |
| `docs/architecture-obsidian.md` and `docs/obsidian-demo-user-flow.md` | [`engineering/architecture.md`](../engineering/architecture.md) and [`engineering/demo-flow.md`](../engineering/demo-flow.md) |
| `docs/architecture-evolution.md` | [`2026-10-06-architecture-history.md`](2026-10-06-architecture-history.md) |
| `docs/design-system.md` | [`engineering/design-system.md`](../engineering/design-system.md) |
| Markdown contract and editor handover | [`engineering/markdown-rendering.md`](../engineering/markdown-rendering.md) and [`2026-07-15-markdown-editor-migration-handover.md`](2026-07-15-markdown-editor-migration-handover.md) |
| `docs/performance-auditing.md` | [`engineering/performance.md`](../engineering/performance.md) |
| Deployment guide and optimisation status/summary | [`operations/import-worker.md`](../operations/import-worker.md), [`engineering/import-pipeline.md`](../engineering/import-pipeline.md), and [`import-optimization-2026-04-01.md`](import-optimization-2026-04-01.md) |
| Dated handovers and `docs/superpowers/` plans/specs | [`handovers.md`](handovers.md) and [`implementation-records.md`](implementation-records.md) |
| `docs/project-report-merged-2026-03-30.md` | [`project-report-2026-03-30.md`](project-report-2026-03-30.md) |

## October 2026 moves

| Previous path | Current path |
|---|---|
| `docs/engineering/architecture-history.md` | [`2026-10-06-architecture-history.md`](2026-10-06-architecture-history.md) |
| `docs/engineering/markdown-editor-migration-handover.md` | [`2026-07-15-markdown-editor-migration-handover.md`](2026-07-15-markdown-editor-migration-handover.md) |
| `docs/engineering/markdown-editor-spike-report.md` | [`2026-07-15-markdown-editor-spike-report.md`](2026-07-15-markdown-editor-spike-report.md) |
| `docs/product/growth-analytics.md` | [`2026-10-04-growth-analytics-retired.md`](2026-10-04-growth-analytics-retired.md) |

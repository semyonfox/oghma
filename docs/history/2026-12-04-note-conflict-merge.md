# Note conflict merge assessment

4 December 2026. A test-only proof of concept on `dev`.

**Recommendation: trial an opt-in, read-only merge preview.** Keep the
editor's current conflict choices until a reader can review the combined
Markdown. A clean line merge can still change the meaning of a note.

The editor uses the note's `updatedAt` to catch a stale save. If both panes
edit the note, autosave stops. Explicit Save fetches the latest stamp and
submits the entire local body. Load theirs takes the latest body and clears
the draft. Either choice can discard independent changes. Earlier fixes
kept base versions paired with their bodies and dealt with late save results.
[Current editor](../../src/components/editor/markdown-editor.tsx) ·
[Base-version fix](https://github.com/semyonfox/oghma/commit/c6bac417) ·
[Late-save fix](https://github.com/semyonfox/oghma/commit/c945df86)

## Before and after

Run `npm test -- --run src/__tests__/components/markdown-editor-load.test.tsx`.
The split-pane test opens synthetic Markdown, edits “Search by title.” to
“Search by title or tag.” and receives a remote edit adding “and file ID” to
the primary-key sentence. The real editor's Save sends only the title edit.
The test-only preview receives the same three bodies and returns both edits.

The preview withholds content for competing changes to the same line and for
a missing base. It preserves CRLF and Markdown hard breaks in the whitespace
fixture. A separate case adds a Markdown link locally while the remote edit
wraps the paragraph in a code fence. The merge reports success, but the
link becomes literal text inside the fence.
[Editor tests](../../src/__tests__/components/markdown-editor-load.test.tsx)

## Grades

| Criterion | Grade | Evidence |
|---|---|---|
| API nuance | Low | One `merge(mine, base, theirs)` call. Supply line arrays because the string default splits on whitespace. Read the conflict flag before joining the result. |
| Type safety | Good | v4 generates declarations from TypeScript. All three inputs have the same type, so the compiler cannot catch swapped arguments to the library. Named inputs and a discriminated result keep that ambiguity inside the preview. |
| Testability | Good | The merge is synchronous and deterministic. Five preview tests call the installed package with synthetic strings and no mocks. The baseline uses the existing editor test's mocked persistence boundary. |
| Cyclomatic complexity | Low | The helper has two decisions, missing base and overlapping edits, for a cyclomatic complexity of three. No branches are added to the editor. |
| Documentation | Good for integration | The tagged README explains argument order, tokenisation and conflict output. The code-fence case exposes the limit of applying line-based merging to Markdown. |
| Deployment changes | None for the experiment | One pinned dev dependency with zero transitive dependencies. The only import is in a test. |

`node-diff3` aligns the two edited documents against a common ancestor and
reports overlaps. Its MIT-licensed v4.0.0 shipped on 13 November 2026,
following v3.2.1 in June. v4 moved to TypeScript and ESM. Recent commits
are concentrated under one maintainer. The pinned release ran on Node 24.
[Tagged README](https://github.com/bhousel/node-diff3/blob/v4.0.0/README.md) ·
[Changelog](https://github.com/bhousel/node-diff3/blob/v4.0.0/CHANGELOG.md) ·
[Commit history](https://github.com/bhousel/node-diff3/commits/main/)

A trial needs the body from the exact version the draft started from.
Recovered drafts store the local body and base stamp, so they can preview
only when that stamped body is still available. Accepting a preview would
need to keep the existing version check in case the note changes again.
Browser responsiveness on long or repetitive notes remains unmeasured.

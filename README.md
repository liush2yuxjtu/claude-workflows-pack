# claude-workflows-pack

A drop-in pack of **Claude Code `Workflow` scripts** (`workflow-js` style — `export const meta = {...}; phase(...); agent(...)`) for repeatable, multi-agent engineering tasks. Mirrors `~/.claude/workflows/` on the author's machine as of publish date.

> Drop any file into `~/.claude/workflows/<name>.js` (or any dir on the workflow resolver path) and invoke it with `Workflow({ name: '<meta.name>', args: {...} })`.

This pack is a mirror of the author's private install. Some workflows (e.g. `full-stack-ai-app.js`) are also published in their own dedicated repos — see **Dedicated repos** below.

---

## Workflows in this pack

| Workflow                                                    | Type         | Lines | Size  | Purpose |
| ----------------------------------------------------------- | ------------ | ----- | ----- | ------- |
| [`audit-fakery.js`](./workflows/audit-fakery.js)                       | `.js` | 7 | 13 KB | Multi-category scan for fake implementations (假 AI / mock / stub / followup TODO / hardcoded fixtures / bypass shells). Parallel scan → adversarial verification → dedup → write `.agent/audit-fakery-report.md`. |
| [`audit-saas-fake-completion.js`](./workflows/audit-saas-fake-completion.js)   | `.js` | 7 KB  | Audit SaaS codebases for fake / superficial task completions. |
| [`audit-saas-fake-completion.ts`](./workflows/audit-saas-fake-completion.ts)   | `.ts` | 19 KB | Same — TypeScript port. |
| [`diagnose-runner-cicd.js`](./workflows/diagnose-runner-cicd.js)             | `.js` | 22 KB | Diagnose win_brain GitLab runner + CI/CD pipeline failures end-to-end. |
| [`feature-triage.js`](./workflows/feature-triage.js)                     | `.js` | 26 KB | Code → reverse requirements → per-feature status/gaps + git-history attribution (who built it / who's the expert / who to assign) → produce a "humans decide" disposition list. |
| [`fmcg-diagnostic-deliverable-ultracode.js`](./workflows/fmcg-diagnostic-deliverable-ultracode.js) | `.js` | 21 KB | Drive fmcg-diagnostic from "wired + 5 slices + mock backend" to shipping-ready: wire full-stack + half-automation + full-automation Chat Box (server + UI parallel) + E2E + WALKTHROUGH. |
| [`full-stack-ai-app.js`](./workflows/full-stack-ai-app.js)                 | `.js` | 24 KB | Build a full-stack AI app in 5 parallel tracks via mock-tracking, then 3 swap-real waves + final mock-residual audit. |
| [`plan-module-review.js`](./workflows/plan-module-review.js)                | `.js` | 26 KB | Module review: map module → find issues by dimension → 3 adversarial verifiers per finding (keep ≥2 votes) → propose pytest for coverage gaps → read-only markdown report. |
| [`plan-prompt-eval-design.js`](./workflows/plan-prompt-eval-design.js)         | `.js` | 22 KB | Generate the full eval asset set for a "prompt → structured plan" pipeline: extract contract → generate annotated test prompt set → define rubric → fill in runnable eval harness → write design-update memo. |
| [`reverse-requirements.js`](./workflows/reverse-requirements.js)             | `.js` | 17 KB | Reverse-engineer requirements from code, dig out the real JTBD kernel, and a SOTA product direction (cars, not faster horses). |
| [`win-brain-full-regression.js`](./workflows/win-brain-full-regression.js)       | `.js` | 20 KB | Run the WinBrain FMCG regression checklist against a locally hosted instance using forged per-group sessions, so group-scoped items run without passwords. |
| [`winbrain-explore-regression-fix.js`](./workflows/winbrain-explore-regression-fix.js) | `.js` | 17 KB | Probe `main` push state + run regression + fix MR!128 conflicts. |

> Sizes are bytes of source. Lines were extracted at publish time — re-run `wc -l workflows/*.js` for current values.

---

## Install — single file

```bash
# Pick any one:
curl -fsSL https://raw.githubusercontent.com/liush2yuxjtu/claude-workflows-pack/main/workflows/full-stack-ai-app.js \
  -o ~/.claude/workflows/full-stack-ai-app.js
```

## Install — full pack

```bash
mkdir -p ~/.claude/workflows
gh repo clone liush2yuxjtu/claude-workflows-pack /tmp/wfp
cp /tmp/wfp/workflows/*.js ~/.claude/workflows/
cp /tmp/wfp/workflows/*.ts ~/.claude/workflows/    # TS port if you want it
```

## Invoke

```js
// In Claude Code (or any Claude Code-compatible runner):
Workflow({
  name: 'full-stack-ai-app',
  args: {
    goal: 'A CRM dashboard with sidebar AI bot for lead triage',
    stack: { frontend: 'next-app-router', backend: 'agent-sdk-ts', db: 'supabase', deploy: 'vercel' },
    scope: ['users', 'leads', 'notes'],
  },
});
```

> **Heads-up:** Several workflows (`win-brain-*`, `fmcg-*`) are wired against the author's private service (`win_brain`, FMCG diagnostic). They will fail or no-op without that target — they are useful as **structural reference** for the parallel agent / mock-tracking / adversarial-verify patterns, not as portable run-anywhere tools.

---

## Dedicated repos

Some workflows also live in their own dedicated repos (same file, sometimes a thinner README):

| Workflow                  | Dedicated repo |
| ------------------------- | -------------- |
| `full-stack-ai-app.js`    | [`liush2yuxjtu/full-stack-ai-app-workflow`](https://github.com/liush2yuxjtu/full-stack-ai-app-workflow) |

If you only need one, clone the dedicated repo. If you want the whole pack, you're in the right place.

---

## Structure of a workflow file

Every `.js` file in this pack follows the same shape — copy this to author a new one:

```js
export const meta = {
  name: 'your-workflow-name',
  description: 'Plain-English one-liner so /workflows can render a tooltip',
  phases: [
    { title: 'Phase 1 — …', detail: 'optional free-text shown in the progress tree' },
    { title: 'Phase 2 — …' },
  ],
};

phase('Phase 1 — …');
log('descriptive progress line');

const result = await parallel([
  () => agent('You are agent A.', { label: 'A', phase: 'Phase 1 — …', schema: {...} }),
  () => agent('You are agent B.', { label: 'B', phase: 'Phase 1 — …' }),
]);
```

Subagent responses with `schema: {...}` are forced through `StructuredOutput` and re-validated at the tool-call layer — use it for anything you intend to index / dedupe / verify downstream.

---

## License

MIT — see [LICENSE](./LICENSE).

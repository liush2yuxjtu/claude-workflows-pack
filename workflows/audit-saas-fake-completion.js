// ============================================================================
//  文件: audit-saas-fake-completion.js
//  作用: SaaS「假完成」审计工作流(JS 版,Workflow 工具直接运行)
//
//  三阶段流水线:
//    Phase 1 Scan       → 静态扫描,把可疑点捞出来
//    Phase 2 Audit      → 并行深度审计,每个可疑点派一个 agent 看真代码
//    Phase 3 Synthesize → 把所有结论合成一份中文报告
// ============================================================================

export const meta = {
  name: 'audit-saas-fake-completion',
  description: 'Audit a SaaS codebase for fake/superficial task completions',
  whenToUse: 'Run after a sprint or PR review when you suspect a feature was "shipped" without real implementation',
  phases: [
    { title: 'Scan',      detail: 'Grep the repo for stub/mock/no-op/TODO patterns' },
    { title: 'Audit',     detail: 'Fan-out: one agent per suspect cluster reads the real code' },
    { title: 'Synthesize', detail: 'Collapse verdicts into a ranked report' },
  ],
}

// ====== Phase 1: Scan ======
phase('Scan')

const SCAN_SCHEMA = {
  type: 'object',
  required: ['suspicious_files', 'patterns_found', 'total_suspects'],
  properties: {
    suspicious_files: { type: 'array', items: { type: 'string' } },
    patterns_found: {
      type: 'object',
      properties: {
        hardcoded_responses:  { type: 'array', items: { type: 'string' } },
        no_ops:               { type: 'array', items: { type: 'string' } },
        mock_data_in_prod:    { type: 'array', items: { type: 'string' } },
        deferred_todos:       { type: 'array', items: { type: 'string' } },
        fake_async:           { type: 'array', items: { type: 'string' } },
        missing_persistence:  { type: 'array', items: { type: 'string' } },
        missing_validation:   { type: 'array', items: { type: 'string' } },
      },
    },
    total_suspects: { type: 'number' },
  },
}

const scanResult = await agent(
  `You are an expert auditor hunting "fake completion" in a SaaS codebase at /Users/liushiyuwin/Documents/name-mapping.

Scan the entire repository for the following anti-patterns.
For each hit, record it as "relative/path/to/file:LINE — one-line description".

PATTERNS TO DETECT
1. hardcoded_responses — Functions returning { success: true } / "ok" / 200 instead of real processing; early-return stubs.
2. no_ops — Methods with empty body or single comment/console.log.
3. mock_data_in_prod — \`mockData\`, \`fakeUsers\`, \`testFixture\`, \`__TEST__\` in non-test files.
4. deferred_todos — TODO / FIXME / HACK / XXX / PLACEHOLDER / NOT IMPLEMENTED / TBD in claimed-complete functions.
5. fake_async — async functions with no await/yield.
6. missing_persistence — API routes that mutate objects but never call DB/save/insert/update.
7. missing_validation — User input passed to business logic with no schema/type check.

EXECUTION
Run ripgrep/grep to collect hits, then read the 5–10 most suspicious files end-to-end.
Exclude: node_modules, .git, dist, build, .next, __pycache__, *.test.*, *.spec.*, fixtures/, __mocks__/, vendor/.

NOTE: This is a Next.js 16 / React 19 SaaS. Patterns to expect (and these are LEGITIMATE, do NOT flag):
- "use client" directive at top of files
- localStorage usage in lib/store.ts (intentional for offline batches)
- matcher.ts deterministic algorithm (no LLM)
- mock/real data toggle (DATA_MODE env var)
- review_feedback to JSONL (intentional persistence)

Fill the schema.`,
  { schema: SCAN_SCHEMA, effort: 'high' },
)

log(`扫描完成:发现 ${scanResult.total_suspects} 个可疑点`)

// ====== Phase 2: Audit ======
phase('Audit')

const AUDIT_SCHEMA = {
  type: 'object',
  required: ['location', 'verdict', 'explanation', 'impact', 'fix_hint'],
  properties: {
    location:    { type: 'string' },
    verdict:     { type: 'string', enum: ['fake', 'partial', 'legitimate'] },
    explanation: { type: 'string' },
    impact:      { type: 'string' },
    fix_hint:    { type: 'string' },
  },
}

const pf = scanResult.patterns_found || {}
const auditTargets = [
  ...(pf.hardcoded_responses  || []).slice(0, 5),
  ...(pf.no_ops               || []).slice(0, 4),
  ...(pf.missing_persistence  || []).slice(0, 4),
  ...(pf.fake_async           || []).slice(0, 3),
  ...(pf.mock_data_in_prod    || []).slice(0, 3),
  ...(pf.deferred_todos       || []).slice(0, 3),
  ...(pf.missing_validation   || []).slice(0, 3),
].filter(Boolean)

if (auditTargets.length === 0) {
  log('未发现可疑目标,跳过深度审计')
} else {
  log(`深度审计 ${auditTargets.length} 个目标(并发)…`)
}

const auditResults = auditTargets.length === 0 ? [] : await parallel(
  auditTargets.map(target => async () =>
    agent(
      `You are doing a targeted fake-completion audit on /Users/liushiyuwin/Documents/name-mapping.

SUSPECT
${target}

TASK
1. Read the file at the path above (full function/method + surrounding context).
2. Understand what the surrounding code CLAIMS to do.
3. Determine whether the body actually does that work or is a shortcut/stub.

VERDICT CRITERIA
• "fake"     — body does nothing useful: no-op, hardcoded value, missing DB write.
• "partial"  — some real work but critical step missing or mocked.
• "legitimate" — code genuinely implements what it claims; any stub is intentional (interface default, well-labelled test helper, documented mock data).

IMPORTANT: This is a Next.js SaaS with mock/real data modes. localStorage in lib/store.ts and "MOCK" labelling in lib/data.ts are INTENTIONAL, not fake completion. Use your judgment.

Return the schema exactly.`,
      { schema: AUDIT_SCHEMA, phase: 'Audit' },
    ),
  ),
)

const confirmed = auditResults
  .filter(Boolean)
  .filter(r => r && (r.verdict === 'fake' || r.verdict === 'partial'))

log(`深度审计完成:${confirmed.length} / ${auditResults.filter(Boolean).length} 个确认为 fake/partial`)

// ====== Phase 3: Synthesize ======
phase('Synthesize')

const report = await agent(
  `You are writing the final audit report for a SaaS fake-completion review.

INPUTS
Scan summary:
${JSON.stringify(scanResult, null, 2)}

Confirmed fake / partial:
${JSON.stringify(confirmed, null, 2)}

REPORT FORMAT
Simplified Chinese (zh-CN). Code paths, identifiers, commands stay in English.

# SaaS 假完成审计报告

## 结论
One paragraph: "发现 X 个确认问题,其中 N 个 fake、M 个 partial。"

## 确认问题清单
For each confirmed item, a section:
### [序号] verdict — file:line
**声称做了什么**: …
**实际做了什么**: …
**影响**: …
**修复建议**: code hint

## 扫描命中但未深度审计(仅供参考)
Bullet list, grouped by pattern.

## 结论 & 下一步
- 如果发现系统性伪完成,指出模块名。
- 如果只有零散 TODO,给出优先级排序。
- 如果全部为 legitimate,直接说"未发现假完成"。`,
  { effort: 'high' },
)

log(report)

return { scan: scanResult, confirmed, report }

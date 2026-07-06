/*
 * ╭─ 这是什么 ────────────────────────────────────────────────────────────╮
 * │ 对一个代码模块做「对抗式代码审查 + 测试覆盖审计」的多 agent 工作流。      │
 * │ 流程：测绘模块 → 分维度找问题 → 每条问题派 3 个怀疑者交叉验证(≥2 票才留)  │
 * │       → 为覆盖缺口提议 pytest → 汇总成 markdown 报告。全程只读，不改码。   │
 * ├─ 怎么用（对 Claude Code 说一句话即可，不用自己写代码）─────────────────┤
 * │   “用 plan-module-review 这个 workflow 审查 <你的模块路径>”               │
 * │ 或显式传参（换成你自己的项目时改这里）：                                  │
 * │   Workflow({ name: 'plan-module-review', args: {                          │
 * │     moduleDir: 'src/你的模块',              // 必改：要审查的模块目录       │
 * │     coreFiles: ['src/你的模块/main.py'],    // 选填：重点文件(数组)         │
 * │     consumerFile: 'src/api/route.py',       // 选填：谁在调用这个模块       │
 * │     testFiles: ['tests/test_xxx.py'],       // 选填：现有测试文件           │
 * │     reportPath: '.agent/review.md',         // 选填：报告输出到哪           │
 * │     testCmd: 'pytest tests/test_xxx.py -q', // 选填：怎么跑测试             │
 * │   }})                                                                     │
 * ├─ 前提 / 成本 ─────────────────────────────────────────────────────────┤
 * │ • 依赖 Claude Code 的 Workflow(多 agent 编排)能力。                       │
 * │ • 会并发派多个子 agent 读代码 + 调 LLM，token 有成本，随发现数增长。       │
 * │ • 不会改你的代码，只产出一份报告(reportPath)。                            │
 * ├─ 想自己改 ────────────────────────────────────────────────────────────┤
 * │ • DIMENSIONS：增删审查维度；每个维度 prompt 里可塞“种子线索”提示重点。     │
 * │   注意：默认种子是本仓库 plan 模块专用，换模块时建议改写或清空这些种子。   │
 * │ • VERIFY_LENSES / confirmed 门槛：调怀疑者视角与保留票数(默认 ≥2/3)。      │
 * │ • 编排原语：phase()=阶段分组，agent()=一个子任务，                        │
 * │   parallel()=并发(等齐再继续)，pipeline()=流水线(逐条往下流，不等齐)。     │
 * ╰───────────────────────────────────────────────────────────────────────╯
 */
export const meta = {
  name: 'plan-module-review',
  description: '对指定代码模块做「对抗式代码审查 + 测试覆盖审计」的多 agent 工作流（只读，只提议不改码）',
  whenToUse:
    '想深挖某个模块的正确性 bug、并发/缓存隐患、边界判断缺陷与测试覆盖缺口时用。每条发现都会被多个不同视角的“怀疑者”交叉验证(≥2 票才保留)，最后汇总成一份按优先级排序的报告。默认指向本仓库 plan 模块，可用 args 指向任意模块。',
  phases: [
    { title: 'Map', detail: '并行 reader 测绘模块结构、分支与现有测试覆盖' },
    { title: 'Review', detail: '每个维度一个 finder，带“种子线索”，同时挖新问题' },
    { title: 'Verify', detail: '每条发现派 3 个不同视角怀疑者，多数通过才保留' },
    { title: 'Coverage', detail: '为确认的覆盖缺口 + 未测符号提议具体 pytest 用例' },
    { title: 'Synthesize', detail: '把确认缺陷 + 测试建议汇总成优先级报告' },
  ],
}

// ---------------------------------------------------------------------------
// 目标路径：全部可经 args 覆盖；默认指向本仓库 plan 模块。
// 用仓库相对路径，所以在项目根或 worktree 下都能跑。换项目时至少改 moduleDir。
// ---------------------------------------------------------------------------
const opts = args || {}
const MODULE_DIR = opts.moduleDir || 'backend/packages/harness/deerflow/scheduler'
// 重点审查文件：传 coreFiles 数组可整体覆盖；不传则用 plan 模块的三个默认文件。
const CORE_FILES = opts.coreFiles || [
  `${MODULE_DIR}/task_content_planner.py`,
  `${MODULE_DIR}/planner_rules.py`,
  `${MODULE_DIR}/planner_cache.py`,
]
const CORE_FILE = CORE_FILES[0]
const RULES_FILE = CORE_FILES[1] || CORE_FILES[0]
const CACHE_FILE = CORE_FILES[2] || CORE_FILES[0]
const CONSUMER_FILE = opts.consumerFile || 'backend/app/gateway/routers/scheduler.py' // 谁在调用这个模块
const TEST_FILES = opts.testFiles || [
  'backend/tests/test_task_content_planner.py',
  'backend/tests/test_scheduler_ai_optimize_endpoint.py',
  'backend/tests/test_scheduler_router_surface.py',
]
const REPORT_PATH = opts.reportPath || '.agent/pr-assets/plan-module-review.md' // 报告输出位置
const TEST_CMD = opts.testCmd ||
  'cd backend && uv run pytest tests/test_task_content_planner.py tests/test_scheduler_ai_optimize_endpoint.py tests/test_scheduler_router_surface.py -q'

// ---------------------------------------------------------------------------
// 各阶段 agent 的结构化输出 schema
// ---------------------------------------------------------------------------
const MAP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['area', 'symbols', 'notes'],
  properties: {
    area: { type: 'string', description: 'Which slice of the module this map covers' },
    symbols: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'file', 'line', 'summary', 'branches', 'tested'],
        properties: {
          name: { type: 'string' },
          file: { type: 'string' },
          line: { type: 'integer' },
          summary: { type: 'string', description: 'One line: what it does' },
          branches: { type: 'array', items: { type: 'string' }, description: 'Distinct logical branches/edge cases worth testing' },
          tested: { type: 'string', enum: ['yes', 'partial', 'no'], description: 'Direct test coverage status from the test files' },
        },
      },
    },
    sideEffects: { type: 'array', items: { type: 'string' }, description: 'LLM/DB/FS/network/global-state effects with file:line' },
    notes: { type: 'string', description: 'Anything a reviewer must know (invariants, cross-file coupling)' },
  },
}

const FINDINGS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['dimension', 'findings'],
  properties: {
    dimension: { type: 'string' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'file', 'line', 'severity', 'category', 'description', 'evidence', 'suggested_fix'],
        properties: {
          id: { type: 'string', description: 'stable slug, e.g. timeout-shutdown-blocks' },
          title: { type: 'string' },
          file: { type: 'string' },
          line: { type: 'integer' },
          severity: { type: 'string', enum: ['high', 'medium', 'low'] },
          category: { type: 'string', enum: ['correctness', 'concurrency', 'cache', 'inference-edge', 'coverage-gap', 'maintainability'] },
          description: { type: 'string', description: 'What is wrong and why it matters in production' },
          evidence: { type: 'string', description: 'Concrete trigger: input/state that exercises the bug, or the exact code path' },
          suggested_fix: { type: 'string', description: 'Proposed fix sketch — DO NOT apply, only describe' },
        },
      },
    },
  },
}

const VERDICT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['finding_id', 'lens', 'is_real', 'confidence', 'reasoning'],
  properties: {
    finding_id: { type: 'string' },
    lens: { type: 'string' },
    is_real: { type: 'boolean', description: 'True only if the defect genuinely reproduces / holds under this lens' },
    confidence: { type: 'number', description: '0..1' },
    reasoning: { type: 'string' },
  },
}

const COVERAGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['proposals'],
  properties: {
    proposals: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['symbol', 'file', 'untested_branch', 'test_name', 'test_sketch'],
        properties: {
          symbol: { type: 'string' },
          file: { type: 'string' },
          untested_branch: { type: 'string', description: 'The specific branch/edge that has no test today' },
          test_name: { type: 'string', description: 'Proposed pytest function name following test_<feature> convention' },
          test_sketch: { type: 'string', description: 'Arrange/act/assert outline (pseudo or real pytest) — proposal only, not written to disk' },
        },
      },
    },
  },
}

const SYNTHESIS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'confirmed_bugs', 'coverage_proposals', 'prioritized_actions', 'report_written'],
  properties: {
    summary: { type: 'string', description: '3-5 sentence executive summary in zh-CN' },
    confirmed_bugs: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'file', 'line', 'severity', 'fix'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          file: { type: 'string' },
          line: { type: 'integer' },
          severity: { type: 'string' },
          fix: { type: 'string' },
        },
      },
    },
    coverage_proposals: { type: 'array', items: { type: 'string' }, description: 'One line per proposed test: name + what it locks down' },
    prioritized_actions: { type: 'array', items: { type: 'string' }, description: 'Ordered do-this-first list' },
    report_written: { type: 'boolean', description: 'True if the markdown report was successfully written to REPORT_PATH' },
  },
}

// ---------------------------------------------------------------------------
// 审查维度 —— 每个 finder 都带上人工读代码时发现的候选热点作为种子。
// 种子是「待证实或证伪的线索」，不是结论：finder 必须各自独立核实，
// 并额外挖掘新问题。
// ---------------------------------------------------------------------------
const DIMENSIONS = [
  {
    key: 'concurrency',
    label: 'Concurrency & timeout',
    prompt:
      `Review CONCURRENCY & TIMEOUT correctness in the plan module. Read ${CORE_FILE} and ${CACHE_FILE} closely.\n\n` +
      'Candidate hot-spots (verify or refute each — do NOT assume true):\n' +
      `1. ${CORE_FILE} _run_chat_with_timeout (~line 205): it submits client.chat to a max_workers=1 ThreadPoolExecutor inside a "with" block and raises TimeoutError on future.result(timeout=...). But "with ThreadPoolExecutor()" calls shutdown(wait=True) on __exit__, and a running thread cannot be cancelled — so after the 30s timeout fires, does the WITH block block the caller until the runaway chat finishes? Trace it. If so, the HTTP 504 path never actually frees the request thread.\n` +
      `2. ${CACHE_FILE}: global dict + Lock. Check eviction (only one oldest entry popped at >= max; oldest-by-insert-time not by access = not true LRU), the deep-copy via json round-trip (non-JSON-serializable values would raise), and any check-then-act races outside the lock.\n` +
      '3. contextvars: _run_chat_with_timeout uses copy_context().run — confirm user/auth context actually propagates into the worker thread and is not lost.\n\n' +
      'Also hunt for NEW concurrency/timeout/global-state defects. Report only defects you can justify with a concrete trigger.',
  },
  {
    key: 'cache-key',
    label: 'Cache key & fast-path correctness',
    prompt:
      `Review CACHE-KEY and FAST-PATH correctness. Read ${CORE_FILE} (optimize, _try_fast_path, _build_low_signal_result), ${RULES_FILE} (build_cache_key, normalize_optimize_payload), and ${CACHE_FILE}.\n\n` +
      'Candidate hot-spots (verify or refute):\n' +
      `1. ${CORE_FILE} optimize (~line 119): it calls set_cached_result(cache_key, fast_path_result), but _try_fast_path always returns fallback_used=True, and set_cached_result early-returns when result.get("fallback_used"). So is that caching call a dead no-op? If yes: dead/misleading code AND every repeat structured-polish recomputes the fast path. Confirm.\n` +
      '2. build_cache_key: does it include every field that changes the OUTPUT? Look for output-affecting inputs that are NOT in the normalized cache dict (e.g. planner_skill.skill_name is passed separately — is content_override/version captured? are notify_users vs notify_channels both relevant?). A missing field = wrong cache reuse across distinct requests.\n' +
      '3. normalize_optimize_payload mutates draft.task_content / description / user_prompt before the cache key is built — confirm key is computed on the NORMALIZED payload consistently with what fast-path/low-signal read, so two semantically-identical requests hash equal and two different ones do not collide.\n\n' +
      'Also hunt for NEW cache-correctness / staleness / collision defects.',
  },
  {
    key: 'inference-edge',
    label: 'Task-type & file-format inference edges',
    prompt:
      `Review INFERENCE-EDGE correctness. Read ${CORE_FILE} (_infer_task_type, _infer_requested_file_format, _coerce_to_executable_protocol) and ${RULES_FILE} (contains_report_signal, is_low_signal_text, is_rewritten_task_content).\n\n` +
      'Candidate hot-spots (verify or refute):\n' +
      '1. _infer_task_type / _infer_requested_file_format match BARE substrings like "md", "json", "csv", "txt", "html" via `token in text`. Do these false-match inside unrelated words (e.g. "md" inside a longer Chinese-pinyin or English word, "json"/"csv" embedded in identifiers)? Construct an input that misclassifies, or refute that it can happen.\n' +
      '2. _infer_requested_file_format default is "xlsx" when nothing matches — for a report_task with no format hint, is silently defaulting to Excel correct, and does it stay consistent with _REPORT_TOOL_BY_FORMAT and _build_report_execution_steps?\n' +
      '3. normalize_summary discards any summary containing "cache" or "快路径" (case-insensitive for cache) — could it wipe a legitimate user/model summary that merely mentions those words?\n' +
      '4. _coerce_to_executable_protocol does brittle string .replace() on Chinese marker substrings and conditionally injects "执行假设/执行步骤" — check the marker-not-present branches silently no-op, leaving an inconsistent task_content.\n\n' +
      'Also hunt for NEW classification / normalization edge defects.',
  },
  {
    key: 'json-robustness',
    label: 'Planner JSON parsing & fallback robustness',
    prompt:
      `Review PLANNER-OUTPUT parsing robustness. Read ${CORE_FILE} (_extract_json ~line 352, normalize_planner_result ~line 214, _build_fallback_task_content).\n\n` +
      'Candidate hot-spots (verify or refute):\n' +
      '1. _extract_json: `text.strip("`")` strips ALL leading/trailing backticks (not just a fence) — does it over-strip content that legitimately starts/ends with a backtick? Also there is a redundant local `import re` even though re is imported at module top.\n' +
      '2. The regex-recovery branch builds a partial dict on JSONDecodeError — confirm downstream normalize_planner_result tolerates recovered dicts with None values (e.g. recovered["task_type"] is None) without crashing, and that the unicode_escape decode of task_content cannot raise.\n' +
      '3. normalize_planner_result: parsed_ok = bool(parsed). A successfully-recovered partial dict is truthy, so fallback_used stays False and planner_error stays None even though JSON was actually broken — is that the intended contract, or does it hide a real parse failure from callers/tests?\n\n' +
      'Also hunt for NEW parsing/fallback/None-handling defects.',
  },
  {
    key: 'coverage-gap',
    label: 'Test-coverage gaps',
    prompt:
      `Identify TEST-COVERAGE GAPS. Read the three module files under ${MODULE_DIR} and the existing tests: ${TEST_FILES.join(', ')}.\n\n` +
      'Known-likely gaps to confirm (and find more):\n' +
      `- ${RULES_FILE}: build_prompt_payload, extract_compact_description, extract_incremental_intent, merge_incremental_intent, is_rewritten_task_content, compact_task_content_text — which have NO direct unit test?\n` +
      `- ${CACHE_FILE}: TTL expiry path, max-entries eviction, fallback_used skip, deep-copy isolation — tested at all?\n` +
      `- ${CORE_FILE}: _extract_json regex-recovery branch, _coerce_to_executable_protocol soft-missing-field downgrade, _infer_requested_file_format md-regex / " text" branches, _run_chat_with_timeout timeout path.\n\n` +
      'Emit each gap as a finding with category "coverage-gap": file, the untested symbol, and the specific branch/edge with no assertion today. Cross-check against the actual test files — do not report a gap that is in fact covered.',
  },
]

// ---------------------------------------------------------------------------
// 阶段 1 — Map：并行 reader 测绘（barrier：Review 需要完整全貌）
// ---------------------------------------------------------------------------
phase('Map')
log('Mapping the plan module surface, branches, and existing test coverage…')

const mapAreas = [
  {
    area: 'core-planner',
    prompt:
      `Map ${CORE_FILE}. For each public method and notable private helper of TaskContentPlannerService, record name, file, line, a one-line summary, its distinct logical branches/edge cases, and whether the existing tests directly cover it. List all side effects (LLM call, FS reads for skills, global cache writes) with file:line.`,
  },
  {
    area: 'rules-and-cache',
    prompt:
      `Map ${RULES_FILE} and ${CACHE_FILE}. For each function record name, file, line, summary, branches, and direct-test status. Call out the cache module's TTL/eviction/locking invariants and the json-roundtrip deep-copy in notes.`,
  },
  {
    area: 'consumer-and-tests',
    prompt:
      `Map how the plan module is consumed and tested. Read ${CONSUMER_FILE} (the /api/scheduler/tasks/optimize-content route → TaskContentPlannerService.optimize, the to_thread call, and the TimeoutError→504 mapping) and the test files ${TEST_FILES.join(', ')}. For symbols here record name/file/line/summary/branches/tested, and in notes summarize WHICH planner behaviours each test file locks down so the Review phase knows what is already pinned.`,
  },
]

const maps = (
  await parallel(
    mapAreas.map((m) => () => agent(m.prompt, { label: `map:${m.area}`, phase: 'Map', schema: MAP_SCHEMA }))
  )
).filter(Boolean)

const mapDigest = JSON.stringify(maps, null, 2)
log(`Map complete: ${maps.length} area maps, ${maps.reduce((n, m) => n + (m.symbols ? m.symbols.length : 0), 0)} symbols.`)

// ---------------------------------------------------------------------------
// 阶段 2+3 — Review 后接 Verify，用 pipeline（维度间无 barrier）：
// 某维度的 finder 一返回，它的 findings 立刻开始验证，
// 此时其他维度的 finder 仍在并行跑。
// ---------------------------------------------------------------------------
phase('Review')

const VERIFY_LENSES = [
  {
    key: 'correctness',
    instruction:
      'Lens = CORRECTNESS. Re-read the cited code yourself. Does the defect logically hold as described? Set is_real=true only if the code genuinely behaves the broken way.',
  },
  {
    key: 'false-positive',
    instruction:
      'Lens = FALSE-POSITIVE HUNT. Assume the finding is WRONG and try to refute it: is the "bug" actually guarded elsewhere, intended by design (check INTENTIONAL_DESIGN.md and surrounding comments), or impossible to trigger? Default is_real=false unless you cannot refute it.',
  },
  {
    key: 'reproduce',
    instruction:
      'Lens = REPRODUCIBILITY. Describe the concrete input/state/sequence that triggers it, or a failing test that would catch it. If you cannot construct a real trigger, is_real=false.',
  },
]

const reviewed = await pipeline(
  DIMENSIONS,
  // Stage 1 — find (seeded, also hunts new)
  (dim) =>
    agent(
      `${dim.prompt}\n\nMODULE MAP (for context, file:line anchors):\n${mapDigest}\n\n` +
        'This is a READ-ONLY review: propose fixes, do NOT edit any file. Return findings with stable ids.',
      { label: `find:${dim.key}`, phase: 'Review', schema: FINDINGS_SCHEMA }
    ),
  // Stage 2 — verify each finding via 3 perspective-diverse skeptics
  (review, dim) => {
    if (!review || !review.findings || review.findings.length === 0) return []
    return parallel(
      review.findings.map((f) => () =>
        parallel(
          VERIFY_LENSES.map((lens) => () =>
            agent(
              `Adversarially verify this code-review finding from the "${dim.label}" dimension.\n\n` +
                `FINDING:\n${JSON.stringify(f, null, 2)}\n\n` +
                `${lens.instruction}\n\nRead the cited file:line directly before deciding. Return your verdict.`,
              { label: `verify:${dim.key}:${f.id}:${lens.key}`, phase: 'Verify', schema: VERDICT_SCHEMA }
            )
          )
        ).then((verdicts) => {
          const real = verdicts.filter(Boolean).filter((v) => v.is_real)
          return { ...f, dimension: dim.key, verdicts: verdicts.filter(Boolean), real_votes: real.length, confirmed: real.length >= 2 }
        })
      )
    )
  }
)

const allFindings = reviewed.flat().filter(Boolean)
const confirmed = allFindings.filter((f) => f.confirmed)
const rejected = allFindings.filter((f) => !f.confirmed)
log(`Review+Verify done: ${allFindings.length} findings, ${confirmed.length} confirmed (>=2/3 skeptics), ${rejected.length} rejected.`)

// ---------------------------------------------------------------------------
// 阶段 4 — Coverage：为确认的覆盖缺口 + 未测符号提议 pytest 用例
// ---------------------------------------------------------------------------
phase('Coverage')

const coverageGaps = confirmed.filter((f) => f.category === 'coverage-gap')
const untestedFromMap = maps
  .flatMap((m) => (m.symbols || []).filter((s) => s.tested === 'no').map((s) => `${s.name} (${s.file}) — branches: ${(s.branches || []).join('; ')}`))

const coverage = await agent(
  'Propose concrete pytest cases that would lock down the confirmed coverage gaps and untested symbols of the plan module.\n\n' +
    `CONFIRMED COVERAGE-GAP FINDINGS:\n${JSON.stringify(coverageGaps, null, 2)}\n\n` +
    `UNTESTED SYMBOLS FROM MAP:\n${untestedFromMap.join('\n') || '(none flagged)'}\n\n` +
    `Existing tests live in: ${TEST_FILES.join(', ')} (follow their style and the test_<feature> naming convention). ` +
    `These are pure/mostly-pure functions, so prefer dependency-free unit tests; mock TaskContentPlannerService.invoke_planner_model / DeerFlowClient.chat only where the LLM is involved.\n` +
    'PROPOSE ONLY — do not write files. For each: the symbol, the untested branch, a pytest function name, and an arrange/act/assert sketch.',
  { label: 'coverage:propose', phase: 'Coverage', schema: COVERAGE_SCHEMA }
)
log(`Coverage: ${coverage && coverage.proposals ? coverage.proposals.length : 0} test proposals.`)

// ---------------------------------------------------------------------------
// 阶段 5 — Synthesize（barrier）：汇总成一份按优先级排序的 markdown 报告
// ---------------------------------------------------------------------------
phase('Synthesize')

const synthesis = await agent(
  'You are the lead reviewer. Produce the final plan-module review report in zh-CN.\n\n' +
    `CONFIRMED BUGS (each survived >=2/3 adversarial skeptics):\n${JSON.stringify(confirmed.filter((f) => f.category !== 'coverage-gap'), null, 2)}\n\n` +
    `REJECTED CANDIDATES (mention briefly so reviewers know they were considered):\n${JSON.stringify(rejected.map((f) => ({ id: f.id, title: f.title, real_votes: f.real_votes })), null, 2)}\n\n` +
    `COVERAGE PROPOSALS:\n${JSON.stringify(coverage, null, 2)}\n\n` +
    'Write a Markdown report with these sections: 1) 概述, 2) 确认缺陷(按 severity 排序, 每条含 file:line / 触发条件 / 建议修复 / 是否刻意设计存疑), 3) 测试覆盖建议(可直接落 pytest 的清单), 4) 已排除的疑似项, 5) 建议执行顺序. ' +
    `Write that Markdown to the file "${REPORT_PATH}" using the Write tool (create parent dirs if needed). ` +
    'Then return the structured synthesis. Set report_written=true only if the file write succeeded; if you cannot write the file, set report_written=false and still return the synthesis.',
  { label: 'synthesize', phase: 'Synthesize', schema: SYNTHESIS_SCHEMA }
)

log(`Synthesis complete. report_written=${synthesis && synthesis.report_written}`)

return {
  module: MODULE_DIR,
  report_path: REPORT_PATH,
  test_command: TEST_CMD,
  counts: {
    findings_total: allFindings.length,
    confirmed: confirmed.length,
    rejected: rejected.length,
    coverage_proposals: coverage && coverage.proposals ? coverage.proposals.length : 0,
  },
  confirmed_findings: confirmed.map((f) => ({ id: f.id, title: f.title, file: f.file, line: f.line, severity: f.severity, category: f.category, real_votes: f.real_votes })),
  synthesis,
}

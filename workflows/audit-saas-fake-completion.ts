// ============================================================================
//  文件: audit-saas-fake-completion.ts
//  作用: SaaS「假完成」审计工作流
//
//  本文件是给 Workflow 引擎执行的脚本(三阶段流水线),不是普通业务代码。
//  运行方式: 通过 /audit-saas-fake-completion 触发或直接调用 Workflow 工具。
//
//  ----------------------------------------------------------------------
//  同事必读(请认真看完再改)
//  ----------------------------------------------------------------------
//  1. 这是「审计」工具,不是「修复」工具 —— 它只产出报告,不会改任何业务代码。
//  2. 整个流程分三阶段,阶段之间是 barrier:
//       Phase 1 Scan       → 静态扫描(grep 类),把可疑点捞出来
//       Phase 2 Audit      → 并行深度审计(每个可疑点派一个 agent 看真实代码)
//       Phase 3 Synthesize → 把所有结论合成一份中文报告
//     只有 Scan 完成才能进 Audit,只有 Audit 全部回来才能进 Synthesize。
//  3. 所有 agent 都用结构化 schema 返回,Workflow 引擎会校验 JSON 形状;
//     不要随便删 required 字段,否则整批结果会被丢弃。
//  4. 代码里的 prompt 是英文 —— 这是故意的,英文 prompt 在代码搜索/审查场景下
//     表现更稳;只有最终给人类看的 report 才是中文。
//  5. 想新增要扫的「假完成」模式: 改 SCAN_SCHEMA + Scan agent prompt +
//     auditTargets 截断表 —— 三处必须同步,否则结果会失真。
// ============================================================================

// ---------------------------------------------------------------------------
//  meta 块 —— 工作流的元数据,Workflow 引擎靠它来登记/路由/展示
// ---------------------------------------------------------------------------
//  name        : 工作流 ID,触发时使用(/audit-saas-fake-completion)
//  description : 一句话功能简介,显示在 /workflows 列表
//  whenToUse   : 触发场景提示,告诉用户在「怀疑某个 PR 假完成」时该用这个
//  phases      : 阶段列表,跟下面的 phase(...) 调用一一对应,title 必须一致
export const meta = {
  name: 'audit-saas-fake-completion',
  description: 'Audit a SaaS codebase for fake/superficial task completions — code that claims to be done but skips the real work',
  whenToUse: 'Run after a sprint or PR review when you suspect a feature was "shipped" without real implementation. Scans for stubs, no-ops, hardcoded responses, missing persistence, and deferred TODOs.',
  phases: [
    { title: 'Scan',      detail: 'Grep the repo for stub/mock/no-op/TODO patterns; build a suspect list' },
    { title: 'Audit',     detail: 'Fan-out: one agent per suspect cluster reads the real code and delivers a fake/legitimate/partial verdict' },
    { title: 'Synthesize', detail: 'Collapse verdicts into a ranked, actionable report' },
  ],
}

// ─────────────────────────────────────────────
// Phase 1 — Scan(静态扫描阶段)
// ─────────────────────────────────────────────
//  目标: 用一个大模型 agent 通读仓库,把「看起来像假完成」的点全列出来。
//  输出: scanResult,严格匹配 SCAN_SCHEMA。
//  注意: 这个阶段只看「嫌疑」,不下结论;真假由 Phase 2 判定。
phase('Scan')

// ---------------------------------------------------------------------------
//  SCAN_SCHEMA —— Phase 1 agent 返回结果的结构约束
// ---------------------------------------------------------------------------
//  设计原则:
//   • 7 个 pattern 桶对应 7 类常见假完成反模式,见 agent prompt 里的 PATTERNS。
//   • 每个桶是「file:line — 描述」的字符串数组,方便 Phase 2 直接拿来用。
//   • suspicious_files 是去重后的文件路径集合,只用于统计,Phase 2 不用它。
//   • total_suspects 是所有桶加起来的长度,用于在 log 里快速展示规模。
//
//  改这个 schema 时务必同时改 agent prompt,否则 agent 返回的内容会被引擎
//  拒收,Phase 2 拿到空数据,整批假完成会被无声地漏掉。
// ---------------------------------------------------------------------------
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

// ---------------------------------------------------------------------------
//  Scan agent —— 单次调用,负责全仓扫雷
// ---------------------------------------------------------------------------
//  prompt 是英文: 模型在「grep + 读代码 + 结构化输出」综合任务上英文更稳。
//  effort: 'high' 是关键 —— 默认 'medium' 会让 agent 在大仓库里漏掉很多点;
//           'high' 强制它多看几轮、读更多上下文。
//
//  7 类反模式详解(对应 schema 里的 7 个桶):
//   1. hardcoded_responses —— 函数假装返回成功,实际上是写死的 {success:true}
//   2. no_ops              —— 函数体只剩 pass / 空块 / 一句 console.log
//   3. mock_data_in_prod   —— 生产代码引用了 mockData / fakeUsers / __TEST__
//   4. deferred_todos      —— 函数内部写 TODO/FIXME/HACK/PLACEHOLDER 但声称完工
//   5. fake_async          —— async 函数里没有 await,披着异步外衣的同步假动作
//   6. missing_persistence —— API 路由构造了对象却没调用 save/insert/update
//   7. missing_validation  —— 用户输入没经过校验直接进业务逻辑
// ---------------------------------------------------------------------------
const scanResult = await agent(
  `You are an expert auditor hunting "fake completion" in a SaaS codebase.

Scan the entire repository (current directory) for the following anti-patterns.
For each hit, record it as "relative/path/to/file:LINE — one-line description".

PATTERNS TO DETECT
──────────────────
1. hardcoded_responses
   • Functions that return a hardcoded { success: true } / "ok" / 200 instead of
     real processing.
   • Early-return stubs: \`return null\`, \`return []\`, \`return {}\` at the top of a
     non-trivial function body.

2. no_ops
   • Methods/functions whose entire body is \`pass\` (Python), an empty block, or a
     single comment.  Constructors are excluded.
   • Event handlers that are registered but contain only a \`console.log\` or no-op.

3. mock_data_in_prod
   • Variables/arrays named \`mockData\`, \`fakeUsers\`, \`testFixture\`, \`dummyXxx\`,
     \`__TEST__\`, etc. that are imported or referenced in non-test files.
   • Hardcoded lists of entities (user IDs, product SKUs, …) in application code.

4. deferred_todos
   • TODO / FIXME / HACK / XXX / PLACEHOLDER / NOT IMPLEMENTED / TBD comments
     inside functions that are claimed to be complete features.

5. fake_async
   • \`async\` functions that contain no \`await\`, no \`Promise\`, no \`yield\` — they are
     synchronously returning a static value under an async façade.

6. missing_persistence
   • API route handlers that construct or mutate in-memory objects but never call
     a DB/ORM method (\`save()\`, \`insert\`, \`update\`, \`upsert\`, \`commit\`, SQL INSERT/UPDATE).
   • "Save" button handlers in the frontend that call \`setState\` / update local store
     but never dispatch an API call.

7. missing_validation
   • Input handlers that receive user data and pass it directly to business logic
     with no schema check, type coercion, or bounds check.
   • Validation code that is commented out or gated behind a flag that is always false.

EXECUTION
─────────
Run shell commands to collect grep hits, then read the 5–10 most suspicious files
end-to-end before filling in the schema.  Prefer \`rg\` (ripgrep) if available,
otherwise \`grep -rn\`.

Exclude: node_modules, .git, dist, build, __pycache__, *.test.*, *.spec.*, fixtures/,
         __mocks__/, test/, tests/, vendor/, .venv.

Fill the schema — every hit as "file:line — description".`,
  { schema: SCAN_SCHEMA, effort: 'high' },
)

// 给用户一个阶段性反馈,即使 agent 失败 schema 校验,这里也能看到规模。
log(`扫描完成：发现 ${scanResult.total_suspects} 个可疑点`)

// ─────────────────────────────────────────────
// Phase 2 — Audit(并行深度审计阶段)
// ─────────────────────────────────────────────
//  目标: 对 Scan 阶段捞出来的每个可疑点,各派一个 agent 去「读真代码、判真假」。
//  并发模型: 用 parallel() 把所有审计任务并发跑 —— 这不是 pipeline,因为
//            每个审计任务独立,不需要等别的任务结果。Phase 3 需要全部回来。
//
//  截断策略(很重要):
//    hardcoded_responses:5 + no_ops:4 + missing_persistence:4 +
//    fake_async:3 + mock_data_in_prod:3 + deferred_todos:3 +
//    missing_validation:3 = 最多 25 个审计目标
//    这是经验值:再多会爆 token 预算,再少会漏掉严重问题。
//    优先级: 写死返回值 > 空操作 > 缺持久化 > 假异步 >
//            生产里的 mock > 拖延的 TODO > 缺校验。
phase('Audit')

// ---------------------------------------------------------------------------
//  AUDIT_SCHEMA —— 每个审计 agent 返回的判定结构
// ---------------------------------------------------------------------------
//  verdict 三态:
//    'fake'      —— 严重,函数几乎什么都没干
//    'partial'   —— 中度,做了部分工作但关键步骤缺失
//    'legitimate' —— 良性,代码确实实现了它声称的功能
//  impact + fix_hint 是给 Phase 3 报告用的;简短即可,Phase 3 会再润色。
// ---------------------------------------------------------------------------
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

// ---------------------------------------------------------------------------
//  审计目标截断表
// ---------------------------------------------------------------------------
//  按「危害 × 误报率」排序后,每类只取前 N 个送进 Phase 2。
//  数字是经验值,改之前请先在大仓库里跑一遍看 Phase 2 的总耗时和 token。
//  注意 filter(Boolean): 上限是上限,实际可能更少(某些桶可能为空)。
// ---------------------------------------------------------------------------
const pf = scanResult.patterns_found
const auditTargets: string[] = [
  ...(pf.hardcoded_responses  || []).slice(0, 5),
  ...(pf.no_ops               || []).slice(0, 4),
  ...(pf.missing_persistence  || []).slice(0, 4),
  ...(pf.fake_async           || []).slice(0, 3),
  ...(pf.mock_data_in_prod    || []).slice(0, 3),
  ...(pf.deferred_todos       || []).slice(0, 3),
  ...(pf.missing_validation   || []).slice(0, 3),
].filter(Boolean)

// 早退逻辑: 没有任何可疑点时跳过整个并行阶段,免得 Phase 3 拿空数据硬写报告。
if (auditTargets.length === 0) {
  log('未发现可疑目标，跳过深度审计')
} else {
  log(`深度审计 ${auditTargets.length} 个目标（并发）…`)
}

// ---------------------------------------------------------------------------
//  并行审计
// ---------------------------------------------------------------------------
//  parallel() 而非 pipeline(): 每个 target 完全独立,无相互依赖,不需要 barrier。
//  每个审计 agent 的 prompt 都包含「嫌疑点 + 判定标准 + 输出 schema」,
//  agent 必须读完真代码才能下结论 —— 这是这个阶段最值钱的部分。
//
//  注意 auditResults.filter(Boolean): parallel 在 agent 报错/用户跳过时会用
//  null 占位,这里必须先过滤,否则下游 JSON.stringify 会炸。
// ---------------------------------------------------------------------------
const auditResults = await parallel(
  auditTargets.map(target => async () =>
    agent(
      `You are doing a targeted fake-completion audit.

SUSPECT
───────
${target}

TASK
────
1. Read the file at the path above (full function/method + surrounding context).
2. Understand what the surrounding code CLAIMS to do (function name, JSDoc, comment,
   adjacent tests, route definition, UI label, etc.).
3. Determine whether the body actually does that work or is a shortcut/stub.

VERDICT CRITERIA
───────────────
• "fake"     — the body does nothing useful: no-op, hardcoded value, missing DB
               write that the caller relies on, missing side-effect.
• "partial"  — some real work happens, but a critical step is missing or mocked.
• "legitimate" — the code genuinely implements what it claims; any stub is
               intentional (e.g., interface default, well-labelled test helper).

Return the schema exactly.  Keep explanation ≤ 3 sentences, fix_hint ≤ 2 sentences.`,
      { schema: AUDIT_SCHEMA, phase: 'Audit' },
    ),
  ),
)

// ---------------------------------------------------------------------------
//  汇总真实问题
// ---------------------------------------------------------------------------
//  只保留 verdict 为 'fake' 或 'partial' 的结果;'legitimate' 是噪声,不进报告。
//  后续 Phase 3 只关心这两类,这样可以压低 token,让报告更聚焦。
// ---------------------------------------------------------------------------
const confirmed = (auditResults.filter(Boolean) as typeof auditResults)
  .filter((r): r is NonNullable<typeof r> => r !== null && (r.verdict === 'fake' || r.verdict === 'partial'))

log(`深度审计完成：${confirmed.length} / ${auditResults.filter(Boolean).length} 个确认为 fake/partial`)

// ─────────────────────────────────────────────
// Phase 3 — Synthesize(报告合成阶段)
// ─────────────────────────────────────────────
//  目标: 把 Scan 的全量命中 + Audit 的确认结论,合成一份「人可以直接读」的
//        中文报告,带优先级和修复建议。
//  单一 agent 调用(非并行): 写报告需要全局视野,让一个 agent 看到所有材料。
phase('Synthesize')

// ---------------------------------------------------------------------------
//  Synthesize agent —— 写最终报告
// ---------------------------------------------------------------------------
//  输入材料:
//    1. scanResult  —— 全量扫描(包含未深度审计的「仅供参考」项)
//    2. confirmed   —— 深度审计后确认的 fake/partial 项
//
//  报告结构(在 prompt 里写死):
//    ## 结论                     — 一段话总结
//    ## 确认问题清单              — 每项 4 字段(声称/实际/影响/修复建议)
//    ## 扫描命中但未深度审计       — 按 pattern 分组的 bullet,提示可能漏网
//    ## 结论 & 下一步             — 优先级排序 + 模块级归因
//
//  语言: zh-CN。代码、路径、命令保持英文。
//  effort: 'high' —— 报告质量直接决定同事能不能一眼看到真问题。
// ---------------------------------------------------------------------------
const report = await agent(
  `You are writing the final audit report for a SaaS fake-completion review.

INPUTS
──────
Scan summary (raw grep pass):
${JSON.stringify(scanResult, null, 2)}

Confirmed fake / partial implementations (deep-audit verdicts):
${JSON.stringify(confirmed, null, 2)}

REPORT FORMAT
─────────────
Write in Simplified Chinese (zh-CN).  Code paths, identifiers, commands stay in English.

# SaaS 假完成审计报告

## 结论
One paragraph: "发现 X 个确认问题，其中 N 个 fake、M 个 partial。最高优先级：…"

## 确认问题清单
For each confirmed item, a section:
### [序号] verdict — file:line
**声称做了什么**：…
**实际做了什么**：…
**影响**：…
**修复建议**：\`code hint\`

## 扫描命中但未深度审计（仅供参考）
Bullet list, grouped by pattern type.

## 结论 & 下一步
- 如果发现系统性伪完成（例如整个模块都是 stub），指出模块名和负责人。
- 如果只有零散 TODO，给出优先级排序建议。
- 如果全部为 legitimate，直接说"未发现假完成"。`,
  { effort: 'high' },
)

// log(report) 会把报告原样打到主会话 —— 用户直接看就行,不用再翻文件。
log(report)

// ---------------------------------------------------------------------------
//  工作流返回值
// ---------------------------------------------------------------------------
//  Workflow 引擎会把这个对象存到 journal,方便后续:
//    • /workflows 历史里重看结果
//    • 后续 workflow 接续处理(例如自动开 issue、修代码等)
//  shape 是约定,改字段名要同步改下游消费者。
// ---------------------------------------------------------------------------
return {
  scan:      scanResult,
  confirmed,
  report,
}
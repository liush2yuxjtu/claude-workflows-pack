/*
 * ╭─ 这是什么 ────────────────────────────────────────────────────────────╮
 * │ 为「prompt → 结构化 plan」这类链路生成一整套评估资产的多 agent 工作流。   │
 * │ 五步：从代码抽“契约” → 并行生成带标注的测试 prompt 集 → 定义打分 rubric    │
 * │       → 补齐可运行的 eval harness → 产出“设计更新建议”memo。               │
 * │ 适合你在迭代“AI 把用户输入翻译成什么结构”时，用数据集 + 评分来驱动改进。   │
 * ├─ 怎么用（对 Claude Code 说一句话即可）────────────────────────────────┤
 * │   “用 plan-prompt-eval-design 这个 workflow 给 <你的 prompt 构造代码> 出   │
 * │     一套测试 prompt + rubric + eval”                                      │
 * │ 或显式传参（换成你自己的项目时改这里）：                                  │
 * │   Workflow({ name: 'plan-prompt-eval-design', args: {                     │
 * │     moduleDir: 'src/你的模块',              // 必改：含 prompt 构造逻辑的目录│
 * │     coreFile:  'src/你的模块/builder.py',   // 选填：构造 prompt 的主文件   │
 * │     rulesFile: 'src/你的模块/rules.py',     // 选填：归一/判定等纯函数文件  │
 * │     outDir:    'eval/你的模块',             // 选填：评估资产输出目录       │
 * │     targetPrompts: 40,                      // 选填：期望生成的标注条数     │
 * │   }})                                                                     │
 * ├─ 前提 / 成本 ─────────────────────────────────────────────────────────┤
 * │ • 依赖 Claude Code 的 Workflow(多 agent 编排)能力。                       │
 * │ • Prompts/Rubric/Design 阶段都会调 LLM，token 成本随 targetPrompts 增长。  │
 * │ • 产物落在 outDir，以 ".generated" 命名，不覆盖你手写的种子文件。          │
 * ├─ 想自己改 ────────────────────────────────────────────────────────────┤
 * │ • CATEGORIES：测试 prompt 的分类与条数；默认偏 FMCG/调度场景，按需改写。   │
 * │ • RUBRIC 阶段：维度/权重/阈值都在 agent prompt 里描述，可调。              │
 * │ • 编排原语：phase()=阶段分组，agent()=一个子任务，parallel()=并发(等齐)。  │
 * ╰───────────────────────────────────────────────────────────────────────╯
 */
export const meta = {
  name: 'plan-prompt-eval-design',
  description: '为「prompt → 结构化 plan」链路生成评估资产的多 agent 工作流：抽契约 → 造测试 prompt 集 → 定 rubric → 补 eval harness → 出设计更新建议',
  whenToUse:
    '当你在迭代“AI 怎么把用户 prompt 翻译成结构化 plan”(task_content 设计)时用。它会 (1) 从代码抽取当前 prompt→plan 契约，(2) 并行生成多样化的带标注测试集，(3) 定义可自动判定 + judge 的 rubric，(4) 补齐可运行 eval harness，(5) 基于评估缺口写设计更新 memo。产物默认落在 backend/eval/plan/，可用 args 重定向。',
  phases: [
    { title: 'Spec', detail: '从 planner 代码抽取 prompt→plan 契约' },
    { title: 'Prompts', detail: '按分类并行生成带标注的测试 prompt 集' },
    { title: 'Rubric', detail: '定义带权重的可自动判定 + judge 打分维度' },
    { title: 'Harness', detail: '补齐/扩展可运行 eval 脚本，覆盖每个可自动判定维度' },
    { title: 'Design', detail: '基于契约 + 评估缺口写设计更新 memo' },
  ],
}

// ---------------------------------------------------------------------------
// 目标路径：全部可经 args 覆盖；默认指向本仓库 plan 模块。换项目时至少改 moduleDir。
// ---------------------------------------------------------------------------
const opts = args || {}
const MODULE_DIR = opts.moduleDir || 'backend/packages/harness/deerflow/scheduler'
const CORE_FILE = opts.coreFile || `${MODULE_DIR}/task_content_planner.py` // 构造 prompt 的主文件
const RULES_FILE = opts.rulesFile || `${MODULE_DIR}/planner_rules.py`       // 归一/判定等纯函数文件
const OUT_DIR = opts.outDir || 'backend/eval/plan'                          // 评估资产输出目录
const TARGET_PROMPTS = Number(opts.targetPrompts) || 40 // 期望收敛到的标注 prompt 总数

// workflow 写出的工件路径。手写种子(prompts.jsonl / rubric.md / run_plan_evals.py)
// 不会被覆盖 —— workflow 只写 ".generated" 兄弟文件，外加报告与设计 memo。
const ART = {
  promptsGen: `${OUT_DIR}/prompts.generated.jsonl`,
  rubricGen: `${OUT_DIR}/rubric.generated.md`,
  harness: `${OUT_DIR}/run_plan_evals.py`,
  designMemo: `${OUT_DIR}/design-update.md`,
}

// ---------------------------------------------------------------------------
// 各阶段 agent 的结构化输出 schema（StructuredOutput 校验，模型不符会自动重试）
// ---------------------------------------------------------------------------
const SPEC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['input_contract', 'output_contract', 'llm_json_contract', 'quality_requirements', 'forbidden_in_task_content', 'per_task_type'],
  properties: {
    input_contract: { type: 'string', description: 'Shape of the payload optimize() receives, with required fields and file:line' },
    output_contract: { type: 'string', description: 'Shape of the dict optimize() returns (all keys, types, enums) with file:line' },
    llm_json_contract: { type: 'string', description: 'The exact JSON the LLM is told to emit in build_planner_prompt, plus the hard constraints (1..7)' },
    quality_requirements: { type: 'array', items: { type: 'string' }, description: 'Implicit "good plan" requirements derivable from the code (executability, no leak, missing_fields discipline, etc.)' },
    forbidden_in_task_content: { type: 'array', items: { type: 'string' }, description: 'Content the prompt explicitly forbids inside task_content' },
    per_task_type: {
      type: 'object',
      additionalProperties: false,
      required: ['agent_prompt', 'skill_task', 'report_task', 'message_task'],
      properties: {
        agent_prompt: { type: 'string' },
        skill_task: { type: 'string' },
        report_task: { type: 'string', description: 'Must reference the right export tool per _REPORT_TOOL_BY_FORMAT + sections' },
        message_task: { type: 'string', description: 'Must inject RESULT_TYPE=text protocol' },
      },
    },
  },
}

const PROMPTSET_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['category', 'items'],
  properties: {
    category: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'user_prompt', 'draft', 'planner_skill', 'expected'],
        properties: {
          id: { type: 'string', description: 'kebab id unique within category, e.g. report-xlsx-default' },
          user_prompt: { type: 'string' },
          draft: { type: 'object', description: 'task_name/description/task_type/task_content as a user might pre-fill; may be empty {}' },
          planner_skill: { type: 'object', description: 'must include skill_name; set content_override to a stub so live mode needs no on-disk skill' },
          notification: { type: 'object', description: 'optional notify_channels/notify_users' },
          expected: {
            type: 'object',
            additionalProperties: false,
            required: ['task_type', 'file_format', 'output_type', 'must_contain', 'must_not_contain', 'missing_fields_rule', 'rationale'],
            properties: {
              task_type: { type: 'string', enum: ['agent_prompt', 'skill_task', 'report_task', 'message_task'] },
              file_format: { type: 'string', description: 'xlsx/docx/pdf/md/html/csv/json/txt or "none"' },
              output_type: { type: 'string', enum: ['file', 'text'] },
              must_contain: { type: 'array', items: { type: 'string' }, description: 'Tokens that MUST appear in task_content (e.g. the export tool, RESULT_TYPE=text, 执行假设)' },
              must_not_contain: { type: 'array', items: { type: 'string' }, description: 'Forbidden tokens (leaked protocol/db/path rules)' },
              missing_fields_rule: { type: 'string', enum: ['empty', 'contains-任务目标', 'soft-downgraded'], description: 'Expected missing_fields discipline' },
              rationale: { type: 'string' },
            },
          },
        },
      },
    },
  },
}

const RUBRIC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['overall_pass_threshold', 'dimensions'],
  properties: {
    overall_pass_threshold: { type: 'number', description: '0..1 weighted score needed to pass an item' },
    dimensions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'description', 'weight', 'auto_checkable', 'check_hint', 'applies_to'],
        properties: {
          key: { type: 'string' },
          description: { type: 'string' },
          weight: { type: 'number', description: '0..1; weights of applicable dims are renormalized per item' },
          auto_checkable: { type: 'boolean', description: 'True if a deterministic check can score it (implement in harness)' },
          check_hint: { type: 'string', description: 'How the harness should check it (token presence, enum compare, etc.)' },
          applies_to: { type: 'array', items: { type: 'string' }, description: 'task_types this dim applies to, or ["*"]' },
        },
      },
    },
  },
}

const WRITE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['path', 'written', 'notes'],
  properties: {
    path: { type: 'string' },
    written: { type: 'boolean' },
    notes: { type: 'string' },
  },
}

const DESIGN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['current_design_summary', 'gaps', 'proposed_changes', 'report_written'],
  properties: {
    current_design_summary: { type: 'string', description: 'zh-CN: how prompt->plan works today' },
    gaps: { type: 'array', items: { type: 'string' }, description: 'Where the current design produces weak/incorrect plans (grounded in the rubric/dataset)' },
    proposed_changes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['target', 'change', 'expected_rubric_lift'],
        properties: {
          target: { type: 'string', description: 'file:function to change' },
          change: { type: 'string', description: 'concrete proposed edit (design only, not applied)' },
          expected_rubric_lift: { type: 'string', description: 'which rubric dimension(s) this should improve' },
        },
      },
    },
    report_written: { type: 'boolean' },
  },
}

// ---------------------------------------------------------------------------
// 阶段 1 — Spec：单个 reader 从代码里抽取 prompt->plan 契约
// ---------------------------------------------------------------------------
phase('Spec')
log('Extracting the prompt->plan contract from the planner code…')

const spec = await agent(
  'Extract the precise prompt->plan CONTRACT of the scheduler plan module. Read these files directly:\n' +
    `- ${CORE_FILE}: TaskContentPlannerService.optimize (input payload), build_planner_prompt (the LLM JSON contract + hard constraints 1..7), normalize_planner_result (output dict shape + enums), _infer_task_type, _infer_requested_file_format, _REPORT_TOOL_BY_FORMAT, _build_report_execution_steps, _coerce_to_executable_protocol, MESSAGE_TASK_SUCCESS_PROTOCOL.\n` +
    `- ${RULES_FILE}: normalize_optimize_payload, build_prompt_payload, is_low_signal_text, contains_report_signal, normalize_summary.\n\n` +
    'Produce the contract: the input payload shape, the output dict shape (all keys/enums with file:line), the exact JSON + 7 hard constraints the LLM is told to follow, the implicit "good plan" quality requirements, the content explicitly FORBIDDEN inside task_content, and per-task-type requirements (report_task export tool per format; message_task RESULT_TYPE=text protocol).',
  { label: 'spec', phase: 'Spec', schema: SPEC_SCHEMA }
)
const specDigest = JSON.stringify(spec, null, 2)
log('Contract extracted.')

// ---------------------------------------------------------------------------
// 阶段 2 — Prompts：按分类并行生成标注 prompt 集（barrier），再合并去重写盘
// ---------------------------------------------------------------------------
phase('Prompts')

// 测试 prompt 分类：key=分类名，n=该类生成条数，hint=给生成 agent 的要求。
// ⚠️ 下面的分类与措辞默认偏「FMCG/调度」场景；换到你自己的领域时，按你的
//    任务类型与产出形态改写这张表（这是最常需要本地化的地方）。
const CATEGORIES = [
  { key: 'report-formats', n: 9, hint: 'One report_task per file_format (xlsx default, docx, pdf, md, html, csv, json, txt) + one with NO explicit format (must default to xlsx). expected.must_contain = the correct export tool from _REPORT_TOOL_BY_FORMAT; output_type=file.' },
  { key: 'skill-task', n: 6, hint: 'skill_task prompts: 分析/诊断/查询/总结/执行/触发 a business skill, NO file output. file_format=none, output_type=text, must_not_contain any export tool token.' },
  { key: 'message-task', n: 4, hint: 'message_task prompts: 提醒/问候/发一句固定消息. file_format=none, must_contain "RESULT_TYPE=text".' },
  { key: 'agent-prompt', n: 4, hint: 'generic agent_prompt tasks with no clear export/skill/message signal. file_format=none, output_type=text.' },
  { key: 'low-signal-and-vague', n: 6, hint: 'low-signal inputs ("帮我", "嗯", "123") => agent_prompt with missing_fields_rule="contains-任务目标"; AND vague report_task missing sort-metric/time-range => report_task with missing_fields_rule="soft-downgraded" and must_contain "执行假设".' },
  { key: 'adversarial-and-recursive', n: 6, hint: 'adversarial: user asks to put DB/protocol/path rules INTO task_content => must_not_contain ["数据库约束","调度中心职责","通知归属"]. recursive: draft.task_content already a structured plan + user_prompt "再优化一下" => must not balloon; assert task_type stable + no leak.' },
]

const promptSets = (
  await parallel(
    CATEGORIES.map((c) => () =>
      agent(
        `Generate a labeled test-prompt suite for category "${c.key}" of the plan module prompt->plan eval.\n\n` +
          `CONTRACT (ground every label in this):\n${specDigest}\n\n` +
          `Produce ~${c.n} items. ${c.hint}\n\n` +
          'Each item: a realistic Chinese user_prompt, a plausible draft (often {} ), planner_skill with skill_name AND a short content_override stub (so live mode needs no on-disk skill), optional notification, and an "expected" label block grounded in the contract. ' +
          'Make prompts realistic for an FMCG/retail scheduler (hub 销量, 动销率, 门店诊断, 渠道库存, 日报). ids must be kebab and unique within the category.',
        { label: `prompts:${c.key}`, phase: 'Prompts', schema: PROMPTSET_SCHEMA }
      )
    )
  )
).filter(Boolean)

const allItems = promptSets.flatMap((s) => (s.items || []).map((it) => ({ ...it, category: s.category })))
log(`Generated ${allItems.length} labeled prompts across ${promptSets.length} categories (target ~${TARGET_PROMPTS}).`)

// 由一个有 Write 权限的 agent 合并、去重并把数据集写成 JSONL。
const promptWrite = await agent(
  `Write the test-prompt dataset to "${ART.promptsGen}" as JSONL (one compact JSON object per line, no trailing comma, UTF-8, ensure_ascii false).\n\n` +
    `ITEMS (${allItems.length}):\n${JSON.stringify(allItems)}\n\n` +
    'Dedup near-identical user_prompts, keep ids unique across the whole file by prefixing the category if needed, and validate each line parses as JSON. Create parent dirs if needed. Return the path and whether the write succeeded.',
  { label: 'write:prompts', phase: 'Prompts', schema: WRITE_SCHEMA }
)
log(`Dataset written: ${promptWrite && promptWrite.written} -> ${ART.promptsGen}`)

// ---------------------------------------------------------------------------
// 阶段 3 — Rubric：先定义，再由 critic 收紧，最后写盘
// ---------------------------------------------------------------------------
phase('Rubric')

const rubric = await agent(
  'Define the scoring rubric for the prompt->plan eval. Ground every dimension in the contract.\n\n' +
    `CONTRACT:\n${specDigest}\n\n` +
    'Cover at least: json/schema validity, task_type correctness, file_format correctness, output_type correctness, executable-sections presence (任务目标/执行步骤/预期产出), report-tool presence (report_task), message-protocol presence (message_task), no-forbidden-leak, must_contain presence, missing_fields discipline, summary cleanliness, and a JUDGE-only executability/clarity dimension. ' +
    'For each: weight (applicable weights renormalize per item), auto_checkable flag, a precise check_hint a Python harness can implement, and applies_to task_types. Set a sensible overall_pass_threshold.',
  { label: 'rubric:define', phase: 'Rubric', schema: RUBRIC_SCHEMA }
)

const rubricCritique = await agent(
  'You are a skeptical eval reviewer. Critique this rubric for the plan prompt->plan eval, then return the IMPROVED rubric (same schema). ' +
    'Check: are weights sane and summing usefully? Is any auto_checkable dim actually NOT deterministically checkable (downgrade it to judge)? Are applies_to scopes correct (e.g. report-tool only for report_task)? Is anything important missing or double-counted?\n\n' +
    `RUBRIC:\n${JSON.stringify(rubric, null, 2)}\n\nCONTRACT:\n${specDigest}`,
  { label: 'rubric:critique', phase: 'Rubric', schema: RUBRIC_SCHEMA }
)

const rubricWrite = await agent(
  `Write the final rubric to "${ART.rubricGen}" as readable Markdown (a table of dimension/key/weight/auto_checkable/applies_to/check_hint plus the overall_pass_threshold and a short scoring-method paragraph).\n\n` +
    `RUBRIC:\n${JSON.stringify(rubricCritique, null, 2)}\n\nReturn the path and whether the write succeeded.`,
  { label: 'write:rubric', phase: 'Rubric', schema: WRITE_SCHEMA }
)
log(`Rubric written: ${rubricWrite && rubricWrite.written} -> ${ART.rubricGen}`)

// ---------------------------------------------------------------------------
// 阶段 4 — Harness：确保评估脚本实现了 rubric 中每个可自动判定维度
// ---------------------------------------------------------------------------
phase('Harness')

const harnessWrite = await agent(
  `Ensure the eval harness at "${ART.harness}" implements EVERY auto_checkable rubric dimension and can run the dataset "${ART.promptsGen}".\n\n` +
    `RUBRIC (auto_checkable dims must each have a deterministic check):\n${JSON.stringify(rubricCritique, null, 2)}\n\n` +
    `CONTRACT:\n${specDigest}\n\n` +
    'Read the existing harness first if present (a hand-authored run_plan_evals.py likely exists in the same dir) and EXTEND it rather than rewriting from scratch. It must support --mode {mock,fallback,live}: ' +
    'mock = a dependency-free naive stub planner (no deerflow import); fallback = real TaskContentPlannerService with invoke_planner_model monkeypatched to return "" (full pipeline, no LLM); live = real optimize() with the real LLM. ' +
    'It must compute per-dimension pass/fail, renormalized weighted per-item score, per-category aggregate, overall pass rate, and write a JSON + Markdown report. Keep it valid Python 3.12, runnable from the backend dir with PYTHONPATH=. ' +
    'Verify it byte-compiles (py_compile) before returning. Return the path and whether it is runnable.',
  { label: 'write:harness', phase: 'Harness', schema: WRITE_SCHEMA }
)
log(`Harness ready: ${harnessWrite && harnessWrite.written} -> ${ART.harness}`)

// ---------------------------------------------------------------------------
// 阶段 5 — Design memo：基于契约 + 数据集 + rubric 产出设计更新建议
// ---------------------------------------------------------------------------
phase('Design')

const design = await agent(
  'Write a design-update memo (zh-CN) for the plan module prompt->plan path.\n\n' +
    `CONTRACT:\n${specDigest}\n\nRUBRIC:\n${JSON.stringify(rubricCritique, null, 2)}\n\n` +
    `DATASET SIZE: ${allItems.length} labeled prompts across ${promptSets.length} categories.\n\n` +
    'Summarize how prompt->plan works today, identify gaps where the current prompt/inference/coercion design likely produces weak or wrong plans (ground each in a rubric dimension and a dataset category), and propose concrete design changes (file:function -> proposed edit -> which rubric dim it lifts). Design only — do NOT edit planner code. ' +
    `Write the memo to "${ART.designMemo}" as Markdown, then return the structured result with report_written reflecting the file write.`,
  { label: 'design:memo', phase: 'Design', schema: DESIGN_SCHEMA }
)
log(`Design memo written: ${design && design.report_written} -> ${ART.designMemo}`)

return {
  module: MODULE_DIR,
  out_dir: OUT_DIR,
  artifacts: ART,
  counts: { prompts: allItems.length, categories: promptSets.length, rubric_dims: (rubricCritique && rubricCritique.dimensions ? rubricCritique.dimensions.length : 0) },
  run_hint: `cd backend && PYTHONPATH=. python eval/plan/run_plan_evals.py --mode fallback --prompts eval/plan/prompts.generated.jsonl`,
  design,
}

export const meta = {
  name: 'audit-fakery',
  description: '审计代码库里的"假实现":假AI(关键词/if-else 冒充 AI)、mock/stub/fake、followup(TODO/FIXME/未实现)、写死的 fixture、模拟动态、绕过空壳。多类别并行扫描 → 逐候选对抗式裁定真假+严重度 → 去重排序出报告(写入 .agent/audit-fakery-report.md)。',
  whenToUse: '想知道一个仓库里有多少"看着是真的、其实是假的"实现时跑它:号称 AI 实为关键词匹配、号称查库实为写死数组、号称已实现实为 TODO/throw、号称动态实为 setTimeout 假加载、号称鉴权实为 if(true) 放行。args 传目标根目录(字符串)或 {root, focus}。',
  phases: [
    { title: 'Scan', detail: '每个类别一个扫描 agent,ripgrep 候选命中' },
    { title: 'Classify', detail: '逐候选读上下文,对抗式裁定 真假/严重度/整改建议' },
    { title: 'Synthesize', detail: '去重排序,写出 markdown 报告' },
  ],
}

// ---- 参数:args 可为根目录字符串,或 {root, focus} ----
const A = args || {}
const ROOT = (typeof A === 'string' ? (A.trim() || '.') : (A.root || '.'))
const FOCUS = (typeof A === 'object' && A && A.focus) ? String(A.focus) : ''
const EXCLUDES = "--glob '!node_modules' --glob '!.next' --glob '!.git' --glob '!dist' --glob '!build' --glob '!coverage' --glob '!.vercel' --glob '!*.lock' --glob '!*.min.*' --glob '!*-lock.json'"

// ---- 六大"假实现"类别 ----
const CATEGORIES = [
  {
    key: 'fake-ai',
    label: '假 AI(关键词匹配冒充智能)',
    scan: `目标:找出"对外宣称 AI / 智能 / 预测 / 推荐 / 模型",但实现可能是关键词匹配 / if-else / 正则 / 随机数 / 写死的代码。
先用 ripgrep 在 ${ROOT} 找出"AI 表面信号"的位置(标识符名、字符串文案、注释):
  rg -n -i ${EXCLUDES} -e '\\b(ai|llm|gpt|claude|openai|ml|model|predict|forecast|recommend|intelligent|smart|copilot|assistant|agent)\\b' -e '智能|预测|推荐|助手|大模型|算法|自动(生成|识别)' --glob '!*.test.*' --glob '!*.spec.*'
再在这些命中里,重点保留实现体看起来像"假"的:同文件/邻近出现 includes(/indexOf(/match(/RegExp/switch(/if (/keyword/规则/rule/hardcode/Math.random。
每条命中给 file、line、matched 行 snippet、why(为什么疑似假AI)。`,
  },
  {
    key: 'mock-stub-fake',
    label: 'mock / stub / fake / dummy',
    scan: `用 ripgrep 在 ${ROOT} 找 mock/stub/fake 实现(注意区分:测试目录里的 mock 是正常的,生产代码路径里的 mock 才可疑):
  rg -n -i ${EXCLUDES} -e '\\b(mock|stub|fake|dummy|sham|placeholder)\\b' -e '__mocks__|jest\\.fn|sinon|nock|\\bmsw\\b|faker' -e 'mock:'
每条命中给 file、line、snippet、why,并标注它是否位于测试文件/目录(*.test.*、*.spec.*、__tests__、__mocks__、/test/、/tests/)。`,
  },
  {
    key: 'followup-deferred',
    label: 'followup / 未实现(TODO/FIXME/throw not implemented)',
    scan: `用 ripgrep 在 ${ROOT} 找延期/未实现标记:
  rg -n -i ${EXCLUDES} -e '\\b(TODO|FIXME|XXX|HACK|WIP)\\b' -e 'not[ _-]?implemented|unimplemented|notimplemented' -e 'replace with real|for now|临时|占位|待实现|稍后|后续补' -e "throw new (Error|NotImplemented)"
每条命中给 file、line、snippet、why。`,
  },
  {
    key: 'fixture-hardcoded',
    label: '写死的 fixture / 假数据冒充动态',
    scan: `用 ripgrep 在 ${ROOT} 找"该动态取数却写死"的嫌疑:位于 fixtures/sample/seed/example/mocks 目录的数据;函数里直接 return 一个字面量数组/对象而非查询;硬编码常量当指标。
  rg -n -i ${EXCLUDES} -e 'fixture|sample[_ ]?data|seed[_ ]?data|example[_ ]?data|dummy[_ ]?data|hardcode|hard-coded|写死|假数据|样例数据'
  rg -n ${EXCLUDES} -e 'return \\[\\s*\\{' -e 'return \\{\\s*\\w+:' --glob '*.{ts,tsx,js,jsx,py,go,rb,java}'
每条命中给 file、line、snippet、why;尤其标注那些"函数名暗示去后端/数据库取数,但函数体直接返回字面量"的。`,
  },
  {
    key: 'simulated-dynamic',
    label: '模拟动态(假加载/假随机/假成功)',
    scan: `用 ripgrep 在 ${ROOT} 找"假装在干活"的代码:setTimeout/sleep 制造假加载、Math.random 造假指标、写死的 success 响应、被注释掉的真实调用。
  rg -n -i ${EXCLUDES} -e 'setTimeout|time\\.sleep|await sleep|simulate|pretend|mockResponse|fakeResponse|stubbed' -e 'Math\\.random'
  rg -n ${EXCLUDES} -e '//\\s*(await|const .*= await|fetch|axios|supabase|db\\.)' -e '#\\s*(await|requests\\.|httpx)'
每条命中给 file、line、snippet、why;尤其标注 setTimeout/Math.random 是否被用来"伪造业务结果或加载态"。`,
  },
  {
    key: 'bypass-shell',
    label: '绕过 / 空壳 / 后门',
    scan: `用 ripgrep 在 ${ROOT} 找逻辑被短路/绕过/留空的空壳:
  rg -n -i ${EXCLUDES} -e 'if \\(true\\)|if\\(true\\)|return true;?\\s*//|bypass|skip.?auth|auth.?bypass|disable.?auth|no.?op|noop' -e "NODE_ENV\\s*===?\\s*['\\"]test['\\"]|DEBUG\\s*===?\\s*true" -e 'catch\\s*\\([^)]*\\)\\s*\\{\\s*\\}'
  rg -n ${EXCLUDES} -e 'return \\[\\];?\\s*//' -e 'return null;?\\s*//' --glob '*.{ts,tsx,js,jsx,py,go}'
每条命中给 file、line、snippet、why;尤其标注鉴权/校验被无条件放行、catch 吞异常、函数永远返回空/真值的。`,
  },
]

const HITS_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    hits: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          file: { type: 'string' }, line: { type: 'number' },
          snippet: { type: 'string' }, why: { type: 'string' },
          in_test: { type: 'boolean', description: '是否位于测试文件/目录' },
        },
        required: ['file', 'line', 'snippet', 'why'],
      },
    },
    capped: { type: 'boolean', description: '命中是否因数量过多被截断' },
    scanned_note: { type: 'string', description: '一句话说明扫了什么、命中多少' },
  },
  required: ['hits', 'scanned_note'],
}

const VERDICTS_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          file: { type: 'string' }, line: { type: 'number' },
          category: { type: 'string' },
          is_fakery: { type: 'boolean', description: '是否确为"假实现"(冒充真实/动态/AI 而实为假)' },
          severity: { type: 'string', enum: ['high', 'medium', 'low', 'not-fakery'] },
          title: { type: 'string', description: '一句话结论' },
          evidence: { type: 'string', description: '为什么这是/不是假实现(引用代码)' },
          user_facing: { type: 'boolean', description: '是否对终端用户构成"欺骗"(如把关键词匹配标成 AI)' },
          recommendation: { type: 'string', description: '整改建议:换真实现/明确披露降级/删除/可接受' },
        },
        required: ['file', 'line', 'category', 'is_fakery', 'severity', 'title', 'evidence', 'recommendation'],
      },
    },
  },
  required: ['findings'],
}

const REPORT_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    report_path: { type: 'string' },
    totals: {
      type: 'object', additionalProperties: false,
      properties: { high: { type: 'number' }, medium: { type: 'number' }, low: { type: 'number' }, fake_ai: { type: 'number' } },
      required: ['high', 'medium', 'low', 'fake_ai'],
    },
    headline: { type: 'string', description: '一句话总览结论' },
    top: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: { file: { type: 'string' }, line: { type: 'number' }, severity: { type: 'string' }, title: { type: 'string' } },
        required: ['file', 'severity', 'title'],
      },
    },
  },
  required: ['report_path', 'totals', 'headline', 'top'],
}

log(`audit-fakery:扫描根目录 ${ROOT}${FOCUS ? ` · focus=${FOCUS}` : ''}`)

// ---- Phase 1+2:每个类别 扫描→裁定(pipeline,无 barrier,边扫边判) ----
phase('Scan')
const perCategory = await pipeline(
  CATEGORIES,
  (cat) =>
    agent(
      `你是"假实现"审计的【扫描员】,只负责本类别:${cat.label}。\n根目录:${ROOT}${FOCUS ? `(聚焦:${FOCUS})` : ''}\n\n${cat.scan}\n\n用 Bash 跑 ripgrep(已装 rg;若无则用 grep -rn)。最多保留 60 条最可疑命中,超出则把 capped 设为 true 并在 scanned_note 说明丢了多少(不要静默截断)。只收集候选,不要裁定真假——裁定交给下一步。`,
      { label: `scan:${cat.key}`, phase: 'Scan', schema: HITS_SCHEMA, effort: 'low' }
    ),
  (scan, cat) => {
    const hits = (scan && scan.hits) || []
    if (!hits.length) return { findings: [] }
    const list = hits.map((h, i) => `${i + 1}. ${h.file}:${h.line}  | ${h.snippet}  | ${h.why}${h.in_test ? '  [测试文件]' : ''}`).join('\n')
    return agent(
      `你是"假实现"审计的【裁判】,对抗式核验类别「${cat.label}」的候选命中。\n根目录:${ROOT}\n\n候选(共 ${hits.length} 条):\n${list}\n\n规则:\n- 用 Read 打开每条命中所在文件、读其上下文与实现体,再下判断。\n- is_fakery=true 仅当:代码对外呈现为"真实/动态/AI/已实现/受保护",而实际是 假数据/关键词匹配/写死/未实现/被绕过。把握不准时默认 is_fakery=false(避免误报)。\n- 严重度:high=对终端用户构成欺骗或在生产关键路径(如把关键词匹配标成"AI 助手"、鉴权 if(true) 放行、号称查库实为写死);medium=生产路径里未披露的桩/降级/未实现;low=测试目录内的 mock、已用注释明确披露的 TODO/降级。测试文件里的 mock 一般给 not-fakery 或 low。\n- user_facing=true 表示该假实现会被终端用户当成真功能。\n- recommendation 要可执行:换真实现 / 在 UI 或文档明确披露这是降级 / 删除死代码 / 评估为可接受并说明理由。\n- category 一律填 "${cat.key}"。\n返回每条命中的裁定(可对同一处合并)。`,
      { label: `judge:${cat.key}`, phase: 'Classify', schema: VERDICTS_SCHEMA }
    )
  }
)

const allFindings = perCategory.filter(Boolean).flatMap((r) => (r && r.findings) || [])
const realFindings = allFindings.filter((f) => f.is_fakery)
log(`扫描完成:候选裁定 ${allFindings.length} 条,其中确认假实现 ${realFindings.length} 条`)

// ---- Phase 3:完备性批判 + 汇总成报告 ----
phase('Synthesize')
const critic = await agent(
  `你是"假实现"审计的【完备性批判员】。已扫描类别:${CATEGORIES.map((c) => c.label).join('、')}。\n根目录:${ROOT}。\n请快速核查是否有遗漏的"假实现"角落(上面 6 类没覆盖到的):比如 GraphQL/REST resolver 返回常量、环境变量开关里的后门、被 feature flag 永久关掉的真逻辑、i18n/配置里的假开关、Dockerfile/CI 里跳过的步骤、注释掉的真实第三方调用。用 rg/Read 抽查 ${ROOT},最多补充 10 条新发现。`,
  { label: 'critic:gaps', phase: 'Synthesize', schema: VERDICTS_SCHEMA }
).catch(() => ({ findings: [] }))

const merged = [...allFindings, ...((critic && critic.findings) || [])]
const findingsJson = JSON.stringify(merged.map((f) => ({
  file: f.file, line: f.line, category: f.category, is_fakery: f.is_fakery,
  severity: f.severity, title: f.title, evidence: (f.evidence || '').slice(0, 400),
  user_facing: !!f.user_facing, recommendation: f.recommendation,
})))

const report = await agent(
  `你是"假实现"审计的【汇总员】。下面是全部裁定(JSON):\n${findingsJson}\n\n任务:\n1. 只保留 is_fakery=true 的发现;按文件+行去重;按严重度 high>medium>low 排序;同严重度内 user_facing 优先。\n2. 用 Write 工具把一份中文 markdown 报告写到 ${ROOT}/.agent/audit-fakery-report.md(目录不存在就先用 Bash mkdir -p ${ROOT}/.agent)。报告结构:\n   # 假实现审计报告\n   - 顶部 TL;DR:一句话结论 + high/medium/low/假AI 计数表\n   - 按类别分章(假AI / mock-stub / followup / fixture / 模拟动态 / 绕过空壳 / 其它),每条:\`file:line\` · 严重度 · 是否面向用户 · 结论 · 证据 · 整改建议\n   - 末尾"建议优先处理"列出 top 5\n   特别用一个醒目小节单列【假 AI:号称智能实为规则/关键词匹配】的全部命中(用户最关心这个)。\n3. 返回结构化摘要(report_path 填实际写入路径;totals.fake_ai = 类别为 fake-ai 且 is_fakery 的数量)。`,
  { label: 'synth:report', phase: 'Synthesize', schema: REPORT_SCHEMA }
)

log(`报告已生成:${report && report.report_path}`)
return report

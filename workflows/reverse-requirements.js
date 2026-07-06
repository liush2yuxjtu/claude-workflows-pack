export const meta = {
  name: 'reverse-requirements',
  description: '逆向需求考古：从代码反推需求/用户故事，再挖出真实 JTBD 内核与 SOTA 产品方向（汽车而非更快的马车）',
  whenToUse: '想从一个现有代码库反推「它到底在满足什么需求」「用户真正要的是什么」「下一代 SOTA 产品该长什么样」时使用。args 可传 {focus, root} 缩小范围。',
  phases: [
    { title: 'Survey', detail: '把仓库切成子系统集群，给出 what-it-is 假设与关键路径' },
    { title: 'Excavate', detail: '每个集群逐文件读代码，抽显式/隐式需求 + 用户故事 + 领域实体' },
    { title: 'Verify', detail: '对抗式核对：每条用户故事是否真有代码支撑，剔除幻觉' },
    { title: 'JTBD', detail: '三视角(买单决策者/一线审单员/创始战略)并行推导真实需求内核' },
    { title: 'Synthesize', detail: '裁判合成 + 对抗式锐化，产出接地气、非套话的最终报告' },
  ],
}

// ---------- args ----------
const focus = (args && args.focus) ? String(args.focus) : null
const root = (args && args.root) ? String(args.root) : '.'
const FOCUS_LINE = focus ? `\n\n【聚焦范围】本次只重点分析与「${focus}」相关的子系统，其余子系统可略读或跳过。` : ''

// ---------- schemas ----------
const CLUSTER_MAP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    project_name: { type: 'string' },
    one_line_what_it_is: { type: 'string', description: '一句话说清这个项目是什么（中文）' },
    primary_users: { type: 'array', items: { type: 'string' }, description: '推断出的主要用户角色' },
    clusters: {
      type: 'array',
      description: '8-14 个子系统集群，覆盖后端引擎/ontology/算法/skill-tool/各前端/JD 专属等',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          key: { type: 'string', description: 'kebab-case 唯一标识' },
          name: { type: 'string' },
          hypothesis: { type: 'string', description: '这个子系统在干什么（中文）' },
          key_paths: { type: 'array', items: { type: 'string' }, description: '代表性文件/目录路径或 glob' },
        },
        required: ['key', 'name', 'hypothesis', 'key_paths'],
      },
    },
  },
  required: ['project_name', 'one_line_what_it_is', 'primary_users', 'clusters'],
}

const EXCAVATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    cluster_key: { type: 'string' },
    files_read: { type: 'array', items: { type: 'string' }, description: '实际打开读过的文件（含行号区间更佳）' },
    domain_entities: { type: 'array', items: { type: 'string' }, description: '领域术语/实体（如 安全库存 K因子 凑SLOG 越库 ABC AKBD配额）' },
    explicit_requirements: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: { req: { type: 'string' }, evidence: { type: 'string', description: 'file:line 或 函数/类名' } },
        required: ['req', 'evidence'],
      },
    },
    implicit_requirements: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: { req: { type: 'string' }, why_inferred: { type: 'string' }, evidence: { type: 'string' } },
        required: ['req', 'why_inferred', 'evidence'],
      },
    },
    user_stories: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          as_a: { type: 'string' }, i_want: { type: 'string' }, so_that: { type: 'string' },
          evidence: { type: 'string', description: '支撑该故事的代码位置' },
        },
        required: ['as_a', 'i_want', 'so_that', 'evidence'],
      },
    },
    surface_feature: { type: 'string', description: '这个集群实现的「表层功能」（即用户嘴上要的“更快的马车/加顶棚”）' },
    smells: { type: 'array', items: { type: 'string' }, description: '可选：过度设计/AI 噱头/半成品/死代码迹象' },
  },
  required: ['cluster_key', 'files_read', 'domain_entities', 'explicit_requirements', 'implicit_requirements', 'user_stories', 'surface_feature'],
}

const VERDICT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    cluster_key: { type: 'string' },
    grounded_stories: { type: 'array', items: { type: 'string' }, description: '确有代码支撑、保留的用户故事' },
    ungrounded_claims: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: { claim: { type: 'string' }, reason: { type: 'string' } },
        required: ['claim', 'reason'],
      },
      description: '无代码支撑/过度解读，应剔除或降级的断言',
    },
    corrections: { type: 'array', items: { type: 'string' }, description: '更准确的改写' },
    confidence: { type: 'number', description: '0-1，对该集群需求还原的整体可信度' },
  },
  required: ['cluster_key', 'grounded_stories', 'ungrounded_claims', 'corrections', 'confidence'],
}

const JTBD_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    lens: { type: 'string' },
    one_sentence_core_need: { type: 'string', description: '一句话的真实需求内核（“更快更舒服到达目的地”那一句，但要落到本项目领域）' },
    jobs_to_be_done: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          job: { type: 'string' },
          dimension: { type: 'string', enum: ['functional', 'emotional', 'social'] },
          evidence_clusters: { type: 'array', items: { type: 'string' } },
        },
        required: ['job', 'dimension', 'evidence_clusters'],
      },
    },
    surface_vs_core: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: { surface_feature: { type: 'string' }, underlying_job: { type: 'string' } },
        required: ['surface_feature', 'underlying_job'],
      },
      description: '把“更快的马车/加顶棚/更稳的老马”逐条映射到它服务的真实 job',
    },
    sota_direction: {
      type: 'object', additionalProperties: false,
      properties: {
        the_car: { type: 'string', description: '本领域的“汽车”是什么——SOTA 产品形态（而非更快的马车）' },
        ai_native_addons: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false,
            properties: {
              addon: { type: 'string' },
              serves_job: { type: 'string' },
              analogy: { type: 'string', description: '对应“冰箱/彩电/后排平板/自动驾驶”里的哪一个' },
            },
            required: ['addon', 'serves_job', 'analogy'],
          },
        },
      },
      required: ['the_car', 'ai_native_addons'],
    },
    gap_analysis: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          area: { type: 'string' },
          current_state: { type: 'string', enum: ['faster-horse', 'half-car', 'car'] },
          evidence: { type: 'string' },
          recommendation: { type: 'string' },
        },
        required: ['area', 'current_state', 'evidence', 'recommendation'],
      },
      description: '现状每块是“更快的马车”还是已经是“汽车”',
    },
  },
  required: ['lens', 'one_sentence_core_need', 'jobs_to_be_done', 'surface_vs_core', 'sota_direction', 'gap_analysis'],
}

const FINAL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    executive_summary: { type: 'string', description: 'CEO 语言的 3-5 句总览：项目是什么 + 真实需求 + SOTA 方向' },
    one_sentence_core_need: { type: 'string' },
    requirements_by_cluster: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          cluster: { type: 'string' },
          surface_feature: { type: 'string' },
          key_user_stories: { type: 'array', items: { type: 'string' } },
          confidence: { type: 'number' },
        },
        required: ['cluster', 'surface_feature', 'key_user_stories', 'confidence'],
      },
    },
    jobs_to_be_done: { type: 'array', items: { type: 'string' } },
    surface_vs_core: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: { surface: { type: 'string' }, core_job: { type: 'string' } },
        required: ['surface', 'core_job'],
      },
    },
    sota_product_direction: {
      type: 'object', additionalProperties: false,
      properties: {
        the_car: { type: 'string' },
        ai_native_addons: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false,
            properties: { addon: { type: 'string' }, serves: { type: 'string' }, analogy: { type: 'string' } },
            required: ['addon', 'serves', 'analogy'],
          },
        },
      },
      required: ['the_car', 'ai_native_addons'],
    },
    gap_analysis: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: { area: { type: 'string' }, state: { type: 'string' }, recommendation: { type: 'string' } },
        required: ['area', 'state', 'recommendation'],
      },
    },
    grounding_notes: { type: 'array', items: { type: 'string' }, description: '哪些结论强接地、哪些是推断、对抗式核验剔除了什么' },
  },
  required: ['executive_summary', 'one_sentence_core_need', 'requirements_by_cluster', 'jobs_to_be_done', 'surface_vs_core', 'sota_product_direction', 'gap_analysis', 'grounding_notes'],
}

// ---------- phase 1: survey ----------
phase('Survey')
log('扫描仓库，切分子系统集群…')
const map = await agent(
  `你是资深产品架构考古员。仓库根目录：${root} 。\n` +
  `任务：通读仓库结构（用 ls / glob / grep / 读 README 与关键入口文件），把它切成 8-14 个**子系统集群**。\n` +
  `对每个集群给出：key(kebab)、name、它在干什么的中文假设、3-8 个代表性 key_paths。\n` +
  `务必覆盖：后端 API 路由层、AI agent 引擎(engine)、ontology/图谱与其自进化(genesis/evolution/soul)、补货/预测/安全库存等算法 services、skill+tool 体系、各个前端(frontend / customer-portal / jd-customer-portal)、JD 客户专属逻辑、数据导入与持久化。\n` +
  `同时给出 project_name、一句话 what-it-is、推断的主要用户角色。${FOCUS_LINE}`,
  { schema: CLUSTER_MAP_SCHEMA, label: 'survey', phase: 'Survey' }
)

const clusters = (map && map.clusters) ? map.clusters : []
log(`切出 ${clusters.length} 个集群：${clusters.map(c => c.name).join(' / ')}`)

// ---------- phase 2+3: excavate -> verify (pipeline, no barrier) ----------
const verified = await pipeline(
  clusters,
  (c) => agent(
    `你是需求考古员，负责子系统【${c.name}】(${c.key})。\n假设：${c.hypothesis}\n` +
    `关键路径：${(c.key_paths || []).join(', ')}\n\n` +
    `任务：**真正打开并逐段读**这些文件（路由、service、算法、skill md、前端组件都要看；该 grep 就 grep 出调用链）。\n` +
    `不要凭文件名猜。基于读到的真实代码抽取：\n` +
    `1) domain_entities：领域术语/实体；\n` +
    `2) explicit_requirements：代码/注释/文案里直说的需求（带 file:line 或符号名证据）；\n` +
    `3) implicit_requirements：代码结构/守卫/默认值/HITL 节点里**暗含**的需求（说明为何这样推断 + 证据）；\n` +
    `4) user_stories：As a <角色> / I want <能力> / so that <价值>，每条带代码证据；\n` +
    `5) surface_feature：这个集群实现的“表层功能”（用户嘴上要的那辆“更快的马车/加顶棚”）；\n` +
    `6) smells：过度设计 / AI 噱头 / 半成品 / 死代码（如有）。\n` +
    `中文叙述，代码标识符保留英文。`,
    { schema: EXCAVATION_SCHEMA, label: `dig:${c.key}`, phase: 'Excavate' }
  ),
  (exc, c) => agent(
    `你是对抗式核验员（怀疑一切）。下面是对子系统【${c.name}】(${c.key}) 抽取出的需求与用户故事：\n` +
    JSON.stringify(exc, null, 2) + '\n\n' +
    `任务：回到真实代码核对每一条。把**确有代码支撑**的用户故事放进 grounded_stories；把**无支撑/过度解读/把噱头当需求**的放进 ungrounded_claims（给出理由）；给出更准确的 corrections；给 0-1 的 confidence。\n` +
    `默认怀疑：拿不出代码位置的断言就算 ungrounded。`,
    { schema: VERDICT_SCHEMA, label: `verify:${c.key}`, phase: 'Verify' }
  )
).then(rs => rs.filter(Boolean))

// pack a compact, grounded corpus for the JTBD lenses
const corpus = clusters.map((c) => {
  const v = verified.find(x => x && x.cluster_key === c.key)
  return {
    cluster: c.name,
    key: c.key,
    hypothesis: c.hypothesis,
    grounded_stories: v ? v.grounded_stories : [],
    corrections: v ? v.corrections : [],
    confidence: v ? v.confidence : null,
  }
})
const corpusStr = JSON.stringify({ project: map ? map.one_line_what_it_is : '', users: map ? map.primary_users : [], clusters: corpus }, null, 2)

// ---------- phase 4: JTBD from 3 lenses (barrier: each needs the whole corpus) ----------
phase('JTBD')
const LENSES = [
  { key: 'buyer', name: '买单决策者视角（区域/渠道经理、采购负责人——他们为什么会买/续费这个系统）' },
  { key: 'operator', name: '一线审单员视角（每天用「小欧」凑单/算补货/处理异常的人——他们的真实痛点与情绪）' },
  { key: 'founder', name: '创始战略视角（FMCG 供应链 + AI 趋势——这个品类的 SOTA 终局是什么）' },
]
const lensResults = (await parallel(LENSES.map((L, i) => () =>
  agent(
    `你在做 Jobs-To-Be-Done 内核挖掘，采用【${L.name}】这一视角（视角编号 ${i + 1}）。\n\n` +
    `这是已对抗式核验过的、接地的需求语料：\n${corpusStr}\n\n` +
    `禁止给出“用户想要更快的马车/加顶棚/更稳的老马”这类表层复述。要穿透到**真实需求内核**（类比：用户真正要的是“更快更舒服地到达目的地”，于是 SOTA 不是更快的马车而是汽车，冰箱/彩电/后排平板/自动驾驶都是服务这一内核）。\n\n` +
    `产出：\n` +
    `- one_sentence_core_need：落到本项目领域的一句话真实需求内核；\n` +
    `- jobs_to_be_done：功能/情感/社交三类 job，各带 evidence_clusters；\n` +
    `- surface_vs_core：把表层功能逐条映射到它服务的真实 job；\n` +
    `- sota_direction.the_car：本领域的“汽车”形态 + ai_native_addons（每个 addon 注明服务哪个 job、对应“冰箱/彩电/后排平板/自动驾驶”哪一类）；\n` +
    `- gap_analysis：现状每块是 faster-horse / half-car / car，带证据与建议。\n` +
    `中文，言之有据，拒绝套话。`,
    { schema: JTBD_SCHEMA, label: `jtbd:${L.key}`, phase: 'JTBD' }
  )
))).filter(Boolean)

// ---------- phase 5: judge synthesis + adversarial sharpening ----------
phase('Synthesize')
log('裁判合成三视角 + 对抗式锐化…')
const final = await agent(
  `你是首席产品策略裁判。下面是三个独立视角的 JTBD 推导：\n${JSON.stringify(lensResults, null, 2)}\n\n` +
  `以及接地的需求语料（用于回溯证据）：\n${corpusStr}\n\n` +
  `任务：合成一份**最终报告**，并做对抗式自检：\n` +
  `1) 凡是落不到具体代码/集群证据的“真实需求内核/SOTA 方向”一律视为套话，要么删除要么补证据；\n` +
  `2) one_sentence_core_need 必须是这个项目独有的、可证伪的一句话，不能是“让用户更高效”这种放之四海皆准的废话；\n` +
  `3) surface_vs_core 至少覆盖项目最显著的表层功能（凑单/补货计算/ontology 自进化/skill 体系/多前端等）；\n` +
  `4) sota_product_direction.the_car 要说清“汽车”是什么、与当前“马车”差在哪；ai_native_addons 用本项目已有或缺失的能力对应“冰箱/彩电/后排平板/自动驾驶”；\n` +
  `5) gap_analysis 诚实标注现状（faster-horse / half-car / car）；\n` +
  `6) grounding_notes 记录：哪些结论强接地、哪些是推断、对抗核验剔除了什么。\n` +
  `requirements_by_cluster 汇总每个集群的 surface_feature + 2-4 条关键用户故事 + confidence。\n` +
  `executive_summary 用 CEO 语言（不写代码术语）。全中文，代码标识符保留英文。`,
  { schema: FINAL_SCHEMA, label: 'synthesize', phase: 'Synthesize', effort: 'high' }
)

return {
  project: map ? { name: map.project_name, what: map.one_line_what_it_is, users: map.primary_users } : null,
  cluster_count: clusters.length,
  verified_clusters: verified.length,
  final,
  per_cluster_verified: verified,
  jtbd_lenses: lensResults,
}

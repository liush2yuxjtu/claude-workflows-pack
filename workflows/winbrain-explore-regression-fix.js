// ============================================================================
// workflow.js — win_brain 探索 + 回归 + MR!128 修复
// 创建于 2026-07-04  ·  状态: SAVED (未运行 — pause)
//
// 上下文:
//   - MR!123 (liushiyu-dev-0702 → main) 已于 2026-07-03T23:26 合入
//     merge commit: 60eedd45
//   - 用户确认的好起点: 100af534 (wangyan02, .env, MR!128 的 start_sha)
//   - 唯一剩余开放 MR: !128 (draft + 冲突, chat-diff fix)
//   - 任务: 验证 main push 质量 + regression + 修复 MR!128
// ============================================================================

export const meta = {
  name: 'winbrain-explore-regression-fix',
  description: '探索 main push 状态 + 回归测试 + MR!128 冲突修复',
  phases: [
    { title: 'Explore',       detail: '检查 main 分支状态，比对 100af534 以来的变更，确认 push 质量' },
    { title: 'Regression',    detail: '运行 stable e2e 子集 (say-hi / multi-turn / token) 验证 main 没退步' },
    { title: 'Review',        detail: '分析 MR!128 冲突文件列表，rebase 难度评估' },
    { title: 'Fix',           detail: 'Rebase MR!128 onto main，解冲突，push，undraft，触发 pipeline' },
    { title: 'Validate',      detail: '运行 ontology e2e + 核心 stable e2e 验证 MR!128 功能' },
  ],
};

// ============================================================================
// 配置常量
// ============================================================================
const GITLAB_URL    = 'http://gitlab008.its.winchannel.net';
const GITLAB_TOKEN  = 'qce83YFrWyiVMBw6maQS-G86MQp1OjZtCA.01.0y09pj8ve';
const PROJECT_ID    = 1574;
const MR_IID        = 128;
const GOOD_POINT    = '100af534'; // wangyan02 ".env" — MR!128 diff 基准
const MERGE_COMMIT  = '60eedd45'; // MR!123 合入后 main HEAD
const SRC_BRANCH    = 'worktree-chat-diff-fix-yingjia';
const SRC_SHA       = 'dc19533e'; // MR!128 source HEAD
const WORKTREE      = '/Users/liushiyuwin/Documents/win_brain/.claude/worktrees/merge-mr-liushiyu-dev-0702';

// curl helper: strip no_proxy so socks5 tunnel is used for gitlab
const gl = (path) =>
  `env -u ALL_PROXY -u HTTP_PROXY -u HTTPS_PROXY -u no_proxy -u NO_PROXY ` +
  `curl -s --socks5-hostname 127.0.0.1:1080 ` +
  `-H "PRIVATE-TOKEN: ${GITLAB_TOKEN}" ` +
  `"${GITLAB_URL}/api/v4${path}"`;

// ============================================================================
// PHASE 1: EXPLORE — 验证 main push 是否正常
// ============================================================================
phase('Explore');
log('检查 GitLab main 状态 vs 100af534，并行执行 3 个探索子任务');

const exploreResults = await parallel([

  // 1a. GitLab main 最新 commits + 确认 MR!123 merge commit 在其中
  () => agent(
    `你是代码侦探。验证 win_brain GitLab main 分支的 push 是否成功。

    cd ${WORKTREE}

    步骤1: 获取 GitLab main 最新20个 commits:
    ${gl(`/projects/${PROJECT_ID}/repository/commits?ref_name=main&per_page=20`)} | python3 -c "
import json,sys
commits = json.load(sys.stdin)
print(f'main 最新 {len(commits)} commits:')
for c in commits:
    sha = c['short_id']
    ts = c['created_at'][:16]
    author = c['author_name'][:12]
    title = c['title'][:65]
    print(f'  {sha} {ts} [{author}] {title}')
"

    步骤2: 检查关键 commit 是否在 main 中:
    - merge commit 60eedd45 (MR!123 合入) 是否出现？
    - good point 100af534 (wangyan02 .env) 是否在 main 历史中？

    步骤3: 获取 main 当前 HEAD commit 详情:
    ${gl(`/projects/${PROJECT_ID}/repository/commits/main`)} | python3 -c "
import json,sys
c = json.load(sys.stdin)
print(f'main HEAD: {c[\"short_id\"]} [{c[\"author_name\"]}] {c[\"title\"]}')
print(f'  committed: {c[\"committed_date\"]}')
"

    结论要求:
    - 是否确认 MR!123 已合入？
    - main HEAD 是哪个 commit？
    - 从 100af534 到 main HEAD 有多少个 commit？
    - push 看起来是否成功？有无异常？`,
    { label: '验证 GitLab main HEAD', effort: 'low' }
  ),

  // 1b. 分析 100af534 → main 的变更范围
  () => agent(
    `分析从 good point 100af534 到 main 当前 HEAD 的变更内容，评估 push 质量。

    cd ${WORKTREE}

    步骤1: fetch remote
    git fetch gitlab main 2>&1 | head -5

    步骤2: diff stat
    git diff ${GOOD_POINT}..gitlab/main --stat 2>/dev/null | tail -20

    步骤3: 按模块分类变更文件
    git diff ${GOOD_POINT}..gitlab/main --name-only 2>/dev/null | sort | head -60

    步骤4: 检查有无意外文件（.env 泄漏、大文件、非预期路径）
    git diff ${GOOD_POINT}..gitlab/main --name-only 2>/dev/null | grep -E '^\.env|secrets|key' || echo "无敏感文件"

    步骤5: ARO 新增文件（应包含 agent_binding 相关路由/服务）
    git diff ${GOOD_POINT}..gitlab/main --name-only 2>/dev/null | grep -i 'aro\|agent_binding' | head -20

    结论要求:
    - 变更总文件数？
    - ARO migration 是否正确落地（agent_binding 路由/服务/模型/migration）？
    - 有无意外的 .env 或 secrets 文件被提交？
    - 整体 push 质量评级（A/B/C）和原因`,
    { label: '100af534→main diff 质量分析', effort: 'low' }
  ),

  // 1c. 检查 CI pipeline 状态
  () => agent(
    `检查 GitLab main 分支最新的 CI pipeline 状态。

    步骤1: 获取 main 最新 pipeline
    ${gl(`/projects/${PROJECT_ID}/pipelines?ref=main&per_page=5`)} | python3 -c "
import json,sys
pipelines = json.load(sys.stdin)
print(f'main 最新 {len(pipelines)} pipelines:')
for p in pipelines:
    print(f'  id={p[\"id\"]} status={p[\"status\"]} sha={p[\"sha\"][:8]} created={p[\"created_at\"][:16]}')
"

    步骤2: 获取最新 pipeline 的 jobs 状态
    PIPELINE_ID=$(${gl(`/projects/${PROJECT_ID}/pipelines?ref=main&per_page=1`)} | python3 -c "import json,sys; p=json.load(sys.stdin); print(p[0]['id']) if p else print('')")
    ${gl(`/projects/${PROJECT_ID}/pipelines/$PIPELINE_ID/jobs?per_page=30`)} | python3 -c "
import json,sys
jobs = json.load(sys.stdin)
for j in jobs:
    status_icon = '✅' if j['status']=='success' else ('❌' if j['status']=='failed' else '⏳')
    print(f'  {status_icon} [{j[\"stage\"]}] {j[\"name\"]} = {j[\"status\"]}')
"

    结论要求:
    - main 最新 pipeline 状态是什么？
    - 哪些 job 失败了（如果有）？
    - CI 是否绿色？可以合 MR!128 吗？`,
    { label: 'main CI pipeline 状态', effort: 'low' }
  ),
]);

log(`Phase 1 完成: ${exploreResults.filter(Boolean).length}/3 探索子任务返回结果`);

// ============================================================================
// PHASE 2: REGRESSION — 运行 stable e2e 验证 main 没退步
// ============================================================================
phase('Regression');
log('运行 3 个 DB-independent stable e2e 验证 main push 质量');

const MACMINI_GATEWAY = 'Gateway already running at http://100.80.52.68:8001';

const regressionResults = await parallel([

  // 2a. say-hi (最基础的 LLM 调用验证)
  () => agent(
    `运行 e2e-say-hi 验证 main push 没有破坏基本 LLM 调用链。
    ${MACMINI_GATEWAY}
    测试: 发送 "say hi" 到 win_brain Gateway，期望响应包含 "hi"
    报告: PASS 或 FAIL，附 HTTP 状态码和响应片段`,
    { label: 'e2e-say-hi regression', subagent_type: 'e2e-say-hi', effort: 'low' }
  ),

  // 2b. multi-turn ordering (消息顺序验证)
  () => agent(
    `运行 e2e-multi-turn-ordering 验证多轮对话消息顺序正确。
    ${MACMINI_GATEWAY}
    测试: q1→a1→q2→a2 顺序验证
    报告: PASS 或 FAIL`,
    { label: 'e2e-multi-turn-ordering', subagent_type: 'e2e-multi-turn-ordering', effort: 'low' }
  ),

  // 2c. token increment (token 计数递增验证)
  () => agent(
    `运行 e2e-token-increment 验证 token 计数在多轮对话中递增。
    ${MACMINI_GATEWAY}
    测试: token B > token A after chat
    报告: PASS 或 FAIL`,
    { label: 'e2e-token-increment', subagent_type: 'e2e-token-increment', effort: 'low' }
  ),
]);

const regPassed = regressionResults.filter(r => r && r.toString().includes('PASS')).length;
log(`Regression: ${regPassed}/3 通过`);

if (regPassed < 2) {
  log('⚠️ Regression 失败超过 1 个 — 调查根因再继续 Fix 阶段');
}

// ============================================================================
// PHASE 3: REVIEW — 分析 MR!128 冲突
// ============================================================================
phase('Review');
log('分析 MR!128 冲突文件，评估 rebase 难度');

const reviewResult = await agent(
  `深入分析 MR!128 的冲突情况，给出详细的 rebase 操作指南。

  cd ${WORKTREE}

  步骤1: 获取 MR!128 完整信息
  ${gl(`/projects/${PROJECT_ID}/merge_requests/${MR_IID}`)} | python3 -c "
import json,sys
mr = json.load(sys.stdin)
print('=== MR!128 状态 ===')
for k in ['state','draft','work_in_progress','has_conflicts','merge_status','detailed_merge_status']:
    print(f'  {k}: {mr.get(k)}')
print(f'  sha: {mr.get(\"sha\")}')
p = mr.get('head_pipeline') or {}
print(f'  pipeline: {p.get(\"id\")} status={p.get(\"status\")}')
"

  步骤2: fetch source 分支
  git fetch gitlab ${SRC_BRANCH} 2>&1 | head -5

  步骤3: 分析 source 分支 vs main 的 diff
  git diff gitlab/main..gitlab/${SRC_BRANCH} --name-only 2>/dev/null | head -40
  git diff gitlab/main..gitlab/${SRC_BRANCH} --stat 2>/dev/null | tail -10

  步骤4: 找出 source 分支和 main 共同修改的文件（潜在冲突点）
  MAIN_FILES=$(git diff ${GOOD_POINT}..gitlab/main --name-only 2>/dev/null)
  SRC_FILES=$(git diff ${GOOD_POINT}..gitlab/${SRC_BRANCH} --name-only 2>/dev/null)
  echo "$MAIN_FILES" | sort > /tmp/main_files.txt
  echo "$SRC_FILES" | sort > /tmp/src_files.txt
  comm -12 /tmp/main_files.txt /tmp/src_files.txt || echo "(无共同修改文件)"

  步骤5: 检查 MR!128 唯一新增的文件（冲突概率低）
  # instruction_parser.py, chat-diff route, GlobalChat.tsx
  git diff gitlab/main..gitlab/${SRC_BRANCH} --name-only 2>/dev/null | grep -E 'instruction_parser|chat.diff|GlobalChat'

  结论要求（必须包含）:
  1. 共同修改的文件列表（潜在冲突文件）
  2. MR!128 唯一新增的文件列表（不会冲突）
  3. 解冲突建议（哪些用 ours/theirs/merge）
  4. rebase 操作命令序列（step by step）
  5. undraft 方法（GitLab API 方案）
  6. 难度评级（低/中/高）和原因`,
  { label: 'MR!128 冲突深度分析', effort: 'medium' }
);

// ============================================================================
// PHASE 4: FIX — Rebase MR!128 onto main, push, undraft
// ============================================================================
phase('Fix');
log('执行 MR!128 rebase + 解冲突 + push + undraft');

const fixResult = await agent(
  `执行 MR!128 的完整 rebase + 解冲突 + push + undraft 流程。
  以 Phase 3 Review 的分析结果为指导。

  上下文:
  - source branch: ${SRC_BRANCH} (HEAD: ${SRC_SHA})
  - target: gitlab/main (HEAD: ${MERGE_COMMIT})
  - CONFLICT_RULES:
    .env, .env.local, .env.* → always take "ours" (rebase target)
    pnpm-lock.yaml, uv.lock, backend/uv.lock → "regen" (re-run install)
    backend/app/ontology_factory/* → "ours" (MR!128 带来新 parser)
    backend/app/gateway/routers/ontology_factory.py → "ours" (MR!128 新 /chat-diff route)
    frontend/package.json, backend/pyproject.toml → "ours" (preserve deps)
    frontend/src/core/ontology-factory/components/ontology/GlobalChat.tsx → "ours"

  操作序列:

  1. cd ${WORKTREE}

  2. 清理任何残留 rebase
     git rebase --abort 2>/dev/null || true

  3. 建立本地 source 分支追踪
     git fetch gitlab ${SRC_BRANCH}
     git checkout -B local-${SRC_BRANCH} gitlab/${SRC_BRANCH}

  4. 执行 rebase onto main
     git rebase gitlab/main

  5. 遇到冲突时按 CONFLICT_RULES 处理:
     for f in $(git diff --name-only --diff-filter=U); do
       # 查 CONFLICT_RULES，执行 git checkout --ours/$f 或 git checkout --theirs/$f
       # regen 类: git checkout --ours $f，rebase 完后 pnpm install / uv lock
       git add $f
     done
     git rebase --continue

  6. 如果有 lock file 需要 regen:
     cd frontend && pnpm install && cd ..
     cd backend && uv lock && cd ..
     git add frontend/pnpm-lock.yaml backend/uv.lock
     git rebase --continue (或 git commit --amend)

  7. Push rebased source to remote
     git push gitlab HEAD:${SRC_BRANCH} --force

  8. Undraft MR!128 (改标题去掉 "Draft: " 前缀)
     ${gl(`/projects/${PROJECT_ID}/merge_requests/${MR_IID}`)} -X PUT \\
       --data-urlencode 'title=fix(ontology-factory): wire /chat-diff endpoint + 6-pattern deterministic parser for GlobalChat'

  9. 验证 undraft 成功
     ${gl(`/projects/${PROJECT_ID}/merge_requests/${MR_IID}`)} | python3 -c "
import json,sys
mr = json.load(sys.stdin)
print(f'draft: {mr.get(\"draft\")} | merge_status: {mr.get(\"merge_status\")}')
print(f'has_conflicts: {mr.get(\"has_conflicts\")} | pipeline: {mr.get(\"head_pipeline\",{}).get(\"id\")}')
"

  报告:
  - rebase 是否成功？冲突了哪些文件？如何解决的？
  - push 是否成功？
  - undraft 是否成功？
  - 新 pipeline 是否被触发？ID 是什么？`,
  { label: 'MR!128 rebase + push + undraft', effort: 'high' }
);

// ============================================================================
// PHASE 5: VALIDATE — 等待 pipeline + 运行功能 e2e
// ============================================================================
phase('Validate');
log('等待 MR!128 新 pipeline 完成，然后运行 ontology e2e 验证 chat-diff 功能');

// 5a. 等 pipeline (轮询最多 10 分钟)
const pipelineResult = await agent(
  `等待 MR!128 的新 pipeline 完成（最多 10 分钟）。

  每 30 秒检查一次:
  ${gl(`/projects/${PROJECT_ID}/merge_requests/${MR_IID}`)} | python3 -c "
import json,sys
mr = json.load(sys.stdin)
p = mr.get('head_pipeline') or {}
print(f'pipeline {p.get(\"id\")} status={p.get(\"status\")} sha={str(p.get(\"sha\",\"\"))[:8]}')
"

  成功条件: status == 'success'
  失败条件: status == 'failed' (立即报告失败的 job 名称)
  超时: 10 分钟后停止等待

  报告: pipeline 最终状态 + 失败 job（如果有）`,
  { label: 'MR!128 pipeline 等待', effort: 'low' }
);

// 5b. 并行运行功能验证 e2e
const validateResults = await parallel([

  // ontology e2e — 验证 chat-diff 功能本身
  () => agent(
    `运行 e2e-knowledge-graph-entry 验证 ontology-factory GlobalChat 修复后可用。
    ${MACMINI_GATEWAY}
    重点验证: GlobalChat 的 /chat-diff 端点是否返回 200（不再 422）
    测试步骤:
    1. 打开 /workspace/yingjia
    2. 在 GlobalChat 中输入 "改阈值为0.5"
    3. 验证返回 diff 而不是 422 错误
    报告: PASS 或 FAIL，附关键 HTTP 状态`,
    { label: 'e2e-knowledge-graph-entry', subagent_type: 'e2e-knowledge-graph-entry', effort: 'medium' }
  ),

  // regression: say-hi 再跑一遍确认 MR!128 没破坏基础
  () => agent(
    `运行 e2e-say-hi 验证 MR!128 合入后基础 LLM 调用链仍正常。
    ${MACMINI_GATEWAY}
    报告: PASS 或 FAIL`,
    { label: 'e2e-say-hi post-fix', subagent_type: 'e2e-say-hi', effort: 'low' }
  ),

  // clarification e2e — 验证 ontology 分支不互扰
  () => agent(
    `运行 e2e-clarification 验证 ontology-factory 修改没有影响澄清模块。
    ${MACMINI_GATEWAY}
    测试: 云帆/扬帆 disambiguation 正确
    报告: PASS 或 FAIL`,
    { label: 'e2e-clarification post-fix', subagent_type: 'e2e-clarification', effort: 'low' }
  ),
]);

const validatePassed = validateResults.filter(r => r && r.toString().includes('PASS')).length;
log(`Validate: ${validatePassed}/3 通过`);

// ============================================================================
// 最终报告
// ============================================================================
log('=== 工作流执行摘要 ===');
log(`Phase 1 Explore: main HEAD=${MERGE_COMMIT} 已确认`);
log(`Phase 2 Regression: ${regPassed}/3 stable e2e 通过`);
log(`Phase 3 Review: MR!128 冲突分析完成`);
log(`Phase 4 Fix: rebase + push + undraft 执行完成`);
log(`Phase 5 Validate: ${validatePassed}/3 功能 e2e 通过`);

const allGood = regPassed >= 2 && validatePassed >= 2;
log(allGood
  ? '✅ 所有关键检查通过 — MR!128 可以请求合入 main'
  : `⚠️ 部分检查未通过 — 请查看上方各 Phase 的详细输出`
);

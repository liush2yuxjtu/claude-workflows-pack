export const meta = {
  name: 'full-stack-ai-app',
  description: '全栈 AI 应用：mock-tracking 最大化并行 — DB explore / design / backend / schema / deploy 五轨同时起跑',
  phases: [
    { title: 'Wave 1 — 五轨同发', detail: '真实 A + mock:A→B + mock:A→C + mock:A+B+C→D + mock:全→E，全部同时跑' },
    { title: 'Wave 2 — mock:A→real:A (B+C)', detail: '用真实 dbContext 重跑 Frontend 和 Backend（并行）' },
    { title: 'Wave 3 — mock:B+C→real:B+C (D)', detail: '用真实 frontend+backend 重跑 DB Schema' },
    { title: 'Wave 4 — mock:D→real:D (E) + Audit', detail: '最终真实部署 + 残余 mock 审计（并行）' },
  ],
}

// ─────────────────────────────────────────────────────────────────────────────
// MOCK CONTRACTS
// 每个 mock 都是上游产出的最小可用 typed stub，让下游无需等待就能立即开工。
// Wave 2-4 的 mock→real 替换会逐步消除这些占位值。
// ─────────────────────────────────────────────────────────────────────────────

const MOCK_DB_CONTEXT = {
  tables: ['users', 'posts', 'comments', 'sessions', 'notifications'],
  views: ['user_activity_summary', 'post_stats'],
  policies: [
    'users: SELECT WHERE auth.uid() = id',
    'posts: SELECT public, INSERT/UPDATE/DELETE WHERE auth.uid() = author_id',
  ],
  indexes: ['users_email_idx', 'posts_created_at_idx', 'comments_post_id_idx'],
  advisories: [],
  recommendations: [
    'Enable RLS on all new tables',
    'Add composite index on (user_id, created_at)',
    'Use uuid_generate_v4() for primary keys',
  ],
}

const MOCK_FRONTEND_RESULT = {
  componentTree: [
    'layout/AppShell.tsx',
    'layout/Sidebar/AiBotPanel.tsx  (collapsible SSE chat)',
    'layout/Sidebar/NavMenu.tsx',
    'layout/Dashboard/TableView.tsx',
    'layout/Dashboard/CardView.tsx',
    'layout/Dashboard/CRUDForm.tsx',
  ].join('\n'),
  designTokens: JSON.stringify({
    colors: { primary: '#6366f1', surface: '#f8fafc', border: '#e2e8f0' },
    spacing: { sidebar: '320px', gap: '1rem' },
    typography: { sans: 'Inter, system-ui', mono: 'JetBrains Mono' },
  }),
  wireframeDesc: '左侧 320px 可折叠 AI bot 面板（SSE 流式聊天），右侧主仪表盘（table/card 切换 + CRUD 弹窗）。',
  critiqueFindings: [
    '次要文本对比度不足（不满足 WCAG AA）',
    '缺少骨架屏，首次加载时有布局抖动',
    'Sidebar z-index 层叠过于复杂',
  ],
  uxPolishNotes: 'Cmd+K 切换 sidebar；AI bot 面板打开时有 focus-trap；确保完整键盘导航。',
}

const MOCK_BACKEND_RESULT = {
  fileTree: 'index.ts  agent.ts  api/chat.ts  api/crud.ts  types.ts  lib/supabase.ts',
  agentConfig: JSON.stringify({
    model: 'claude-sonnet-5',
    tools: ['db_query', 'create_record', 'update_record'],
    stream: true,
  }),
  apiRoutes: [
    'POST /api/chat  (SSE streaming)',
    'GET    /api/:resource',
    'POST   /api/:resource',
    'PATCH  /api/:resource/:id',
    'DELETE /api/:resource/:id',
  ],
}

const MOCK_DB_SCHEMA = {
  migrationsApplied: [
    '20260706_001_initial_schema.sql',
    '20260706_002_rls_policies.sql',
    '20260706_003_indexes.sql',
  ],
  tablesNow: ['users', 'posts', 'comments', 'sessions', 'notifications'],
  rlsPoliciesAdded: [
    'users_select_own', 'posts_public_read', 'posts_crud_own',
    'comments_public_read', 'comments_crud_own',
  ],
  indexesAdded: [
    'idx_posts_author_id', 'idx_comments_post_id',
    'idx_notifications_user_id', 'idx_sessions_user_id',
  ],
  typeFilePath: 'types/supabase.ts',
}

// ─────────────────────────────────────────────────────────────────────────────
// WAVE 1 — 五轨同发（全部 parallel，第0秒起跑）
//
// 甘特图：
//   track-A  ████████████████████  real: DB Explore
//   track-B  ████████████████████  mock:A → real: Frontend Design
//   track-C  ████████████████████  mock:A → real: Backend
//   track-D  ████████████████████  mock:A+B+C → real: DB Schema
//   track-E  ████████████████████  mock:A+B+C+D → real: Deploy (smoke)
//
// 五轨结束后：
//   • 真实 dbContext 已就绪（来自 track-A）
//   • 其余四轨产出的是"带 mock 输入的真实逻辑"，供 Wave 2-4 逐步换成真实输入
// ─────────────────────────────────────────────────────────────────────────────
phase('Wave 1 — 五轨同发')
log('🚀 Wave 1: 五轨全部同时启动，无任何阻塞')

const [
  realDbContext,
  mockBasedFrontend,
  mockBasedBackend,
  mockBasedDbSchema,
  mockBasedDeploy,
] = await parallel([

  // ── track-A: 真实 DB Explore ─────────────────────────────────────────────
  () => agent(
    `You are the data pre-exploration agent.

Plugin source (data): https://github.com/anthropics/knowledge-work-plugins/tree/main/data
Skills: data-context-extractor + all other skills in /data README.

Steps:
1. Confirm each data plugin skill is available in this session.
2. Run data-context-extractor via mcp supabase tools
   (list_tables, execute_sql, get_advisors type=security, type=performance).
3. Enumerate all tables, views, RLS policies, indexes, and advisories.
4. Return structured JSON.`,
    {
      label: 'real:db-explore',
      phase: 'Wave 1 — 五轨同发',
      schema: {
        type: 'object',
        properties: {
          tables:          { type: 'array', items: { type: 'string' } },
          views:           { type: 'array', items: { type: 'string' } },
          policies:        { type: 'array', items: { type: 'string' } },
          indexes:         { type: 'array', items: { type: 'string' } },
          advisories:      { type: 'array', items: { type: 'string' } },
          recommendations: { type: 'array', items: { type: 'string' } },
        },
        required: ['tables', 'views', 'policies', 'indexes', 'advisories', 'recommendations'],
      },
    }
  ),

  // ── track-B: mock:A → real Frontend Design ───────────────────────────────
  () => agent(
    `You are the frontend design agent.

⚠️ mock:A — DB context below is a MOCK stub. Design decisions based on it
   will be refined in Wave 2 when real DB context arrives.

Plugin source (design): https://github.com/anthropics/knowledge-work-plugins/tree/main/design
Skills: frontend-design, design:critique, ui-ux-pro-max + all in /design folder.

MOCK DB context:
${JSON.stringify(MOCK_DB_CONTEXT, null, 2)}

Deliverables:
1. Component tree: sidebar AI bot panel (SSE) + dashboard (table/card + CRUD).
2. Tailwind design-tokens snippet.
3. Wireframe prose for sidebar + dashboard.
4. design:critique pass — ≥ 3 findings.
5. ui-ux-pro-max pass — WCAG AA + motion notes.

Return { componentTree, designTokens, wireframeDesc, critiqueFindings, uxPolishNotes }.`,
    { label: 'mock:A→real:frontend', phase: 'Wave 1 — 五轨同发' }
  ),

  // ── track-C: mock:A → real Backend ──────────────────────────────────────
  () => agent(
    `You are the backend scaffold agent.

⚠️ mock:A — DB context below is a MOCK stub. Table names / CRUD routes
   will be corrected in Wave 2 when real DB context arrives.

Plugin source (engineering): https://github.com/anthropics/knowledge-work-plugins/tree/main/engineering
Skills: agent-sdk-dev / new-sdk-app + all in /engineering folder.

MOCK DB context:
${JSON.stringify(MOCK_DB_CONTEXT, null, 2)}

Requirements:
1. Scaffold Claude Agent SDK TypeScript app (model: claude-sonnet-5).
2. POST /api/chat — SSE streaming endpoint.
3. CRUD REST layer for every table in mock DB context.
4. Sidebar AI bot tools: db_query (read-only), create_record, update_record.
5. Return file tree + key file contents: index.ts, agent.ts, api/chat.ts,
   api/crud.ts, types.ts, lib/supabase.ts.`,
    { label: 'mock:A→real:backend', phase: 'Wave 1 — 五轨同发' }
  ),

  // ── track-D: mock:A+B+C → real DB Schema ─────────────────────────────────
  () => agent(
    `You are the Supabase database agent.

⚠️ mock:A+B+C — all three inputs below are MOCK stubs.
   Schema will be re-applied with real inputs in Wave 3.

Plugin source: https://github.com/supabase-community/supabase-plugin
MCP tools: apply_migration, execute_sql, list_tables, get_advisors,
           generate_typescript_types, search_docs.

MOCK DB context:   ${JSON.stringify(MOCK_DB_CONTEXT, null, 2)}
MOCK Frontend:     ${JSON.stringify(MOCK_FRONTEND_RESULT, null, 2)}
MOCK Backend:      ${JSON.stringify(MOCK_BACKEND_RESULT, null, 2)}

Steps:
1. Draft migrations for tables/columns inferred from mock context.
2. Enable RLS + authenticated policies on all tables.
3. Add indexes on FK columns + ORDER BY / WHERE columns.
4. Run get_advisors (security + performance) and log findings.
5. generate_typescript_types.
6. Return { migrationsApplied, tablesNow, rlsPoliciesAdded, indexesAdded, typeFilePath }.`,
    {
      label: 'mock:A+B+C→real:db-schema',
      phase: 'Wave 1 — 五轨同发',
      schema: {
        type: 'object',
        properties: {
          migrationsApplied: { type: 'array', items: { type: 'string' } },
          tablesNow:         { type: 'array', items: { type: 'string' } },
          rlsPoliciesAdded:  { type: 'array', items: { type: 'string' } },
          indexesAdded:      { type: 'array', items: { type: 'string' } },
          typeFilePath:      { type: 'string' },
        },
        required: ['migrationsApplied', 'tablesNow', 'rlsPoliciesAdded', 'indexesAdded', 'typeFilePath'],
      },
    }
  ),

  // ── track-E: mock:A+B+C+D → real Deploy (smoke run) ─────────────────────
  () => agent(
    `You are the Vercel deployment agent.

⚠️ mock:A+B+C+D — all inputs are MOCK stubs. This is an early smoke-run
   to validate the deploy pipeline. Final production deploy happens in Wave 4
   with real inputs.

Plugin source: https://github.com/vercel/vercel-plugin
MCP tools: deploy_to_vercel, list_projects, get_project, get_deployment,
           get_deployment_build_logs, get_runtime_logs, get_runtime_errors,
           search_vercel_documentation, list_teams.

MOCK Backend:    ${JSON.stringify(MOCK_BACKEND_RESULT, null, 2)}
MOCK Frontend:   ${JSON.stringify(MOCK_FRONTEND_RESULT, null, 2)}
MOCK DB Schema:  ${JSON.stringify(MOCK_DB_SCHEMA, null, 2)}

Steps:
1. Scaffold vercel.json (functions config, rewrites /api/* → backend).
2. Set env vars: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY,
   ANTHROPIC_API_KEY (model=claude-sonnet-5).
3. Deploy to PREVIEW (not production — this is the smoke run).
4. Smoke check: GET / → 200; POST /api/chat → SSE stream.
5. Log any cold-start errors from get_runtime_errors.
6. Return { smokeDeployUrl, envVarsSet, smokeCheckResults, issues }.`,
    {
      label: 'mock:ALL→real:deploy-smoke',
      phase: 'Wave 1 — 五轨同发',
      schema: {
        type: 'object',
        properties: {
          smokeDeployUrl:    { type: 'string' },
          envVarsSet:        { type: 'array', items: { type: 'string' } },
          smokeCheckResults: { type: 'array', items: { type: 'string' } },
          issues:            { type: 'array', items: { type: 'string' } },
        },
        required: ['smokeDeployUrl', 'envVarsSet', 'smokeCheckResults', 'issues'],
      },
    }
  ),
])

log(`✅ Wave 1 done — real DB: ${realDbContext.tables.length} tables | smoke: ${mockBasedDeploy.smokeDeployUrl}`)
// ─────────────────────────────────────────────────────────────────────────────
// WAVE 2 — mock:A → real:A（B 和 C 并行）
//
// 现在 realDbContext 已拿到，用真实 DB 信息重跑 Frontend 和 Backend。
// B 和 C 互不依赖，继续并行。
// ─────────────────────────────────────────────────────────────────────────────
phase('Wave 2 — mock:A→real:A (B+C)')
log('🔄 Wave 2: 用真实 dbContext 同时重跑 Frontend 和 Backend')

const [realFrontend, realBackend] = await parallel([

  // ── wave2-B: real:A → real Frontend Design ───────────────────────────────
  () => agent(
    `You are the frontend design agent (Wave 2 — real:A pass).

Previously you ran with a MOCK DB context. Now you have the REAL DB context.
Apply all corrections: update component tree to reflect actual tables/views,
revise wireframe descriptions, re-run design:critique and ui-ux-pro-max.

Plugin source (design): https://github.com/anthropics/knowledge-work-plugins/tree/main/design
Skills: frontend-design, design:critique, ui-ux-pro-max + all in /design folder.

REAL DB context:
${JSON.stringify(realDbContext, null, 2)}

Wave 1 mock-based output (use as starting point, correct as needed):
${JSON.stringify(mockBasedFrontend, null, 2)}

Deliverables (same schema, corrected values):
Return { componentTree, designTokens, wireframeDesc, critiqueFindings, uxPolishNotes }.`,
    { label: 'real:A→real:frontend', phase: 'Wave 2 — mock:A→real:A (B+C)' }
  ),

  // ── wave2-C: real:A → real Backend ───────────────────────────────────────
  () => agent(
    `You are the backend scaffold agent (Wave 2 — real:A pass).

Previously you ran with a MOCK DB context. Now you have the REAL DB context.
Update CRUD routes to match actual table names; adjust db_query tool's
allowed table list; regenerate types.ts from real schema.

Plugin source (engineering): https://github.com/anthropics/knowledge-work-plugins/tree/main/engineering
Skills: agent-sdk-dev / new-sdk-app + all in /engineering folder.

REAL DB context:
${JSON.stringify(realDbContext, null, 2)}

Wave 1 mock-based output (use as base, correct table names and routes):
${JSON.stringify(mockBasedBackend, null, 2)}

Return corrected { fileTree, agentConfig, apiRoutes } plus key file diffs.`,
    { label: 'real:A→real:backend', phase: 'Wave 2 — mock:A→real:A (B+C)' }
  ),
])

log(`✅ Wave 2 done — real frontend + real backend ready`)
// ─────────────────────────────────────────────────────────────────────────────
// WAVE 3 — mock:B+C → real:B+C（重跑 DB Schema）
//
// 真实 frontend + 真实 backend 已就绪，用它们替换 mock 重跑 Supabase schema。
// ─────────────────────────────────────────────────────────────────────────────
phase('Wave 3 — mock:B+C→real:B+C (DB Schema)')
log('🔄 Wave 3: 用真实 frontend + backend 重跑 DB Schema')

const realDbSchema = await agent(
  `You are the Supabase database agent (Wave 3 — real:A+B+C pass).

Previously schema was applied with MOCK frontend/backend inputs.
Now apply corrections using the real component tree and real API routes.

Plugin source: https://github.com/supabase-community/supabase-plugin
MCP tools: apply_migration, execute_sql, list_tables, get_advisors,
           generate_typescript_types, search_docs.

REAL DB context:
${JSON.stringify(realDbContext, null, 2)}

REAL Frontend:
${JSON.stringify(realFrontend, null, 2)}

REAL Backend:
${JSON.stringify(realBackend, null, 2)}

Wave 1 mock-based schema (reference — patch deltas only, don't re-run no-op migrations):
${JSON.stringify(mockBasedDbSchema, null, 2)}

Steps:
1. list_tables — compare against real component needs and API routes.
2. Apply delta migrations only (skip what the mock run already applied correctly).
3. Verify/update RLS policies to match real auth patterns from backend.
4. Add any missing indexes surfaced by real CRUD routes.
5. Re-run get_advisors (security + performance); fix critical items.
6. generate_typescript_types — emit updated types file.
7. Return { migrationsApplied, tablesNow, rlsPoliciesAdded, indexesAdded, typeFilePath }.`,
  {
    label: 'real:A+B+C→real:db-schema',
    schema: {
      type: 'object',
      properties: {
        migrationsApplied: { type: 'array', items: { type: 'string' } },
        tablesNow:         { type: 'array', items: { type: 'string' } },
        rlsPoliciesAdded:  { type: 'array', items: { type: 'string' } },
        indexesAdded:      { type: 'array', items: { type: 'string' } },
        typeFilePath:      { type: 'string' },
      },
      required: ['migrationsApplied', 'tablesNow', 'rlsPoliciesAdded', 'indexesAdded', 'typeFilePath'],
    },
  }
)

log(`✅ Wave 3 done — ${realDbSchema.migrationsApplied.length} migrations, ${realDbSchema.rlsPoliciesAdded.length} RLS policies`)
// ─────────────────────────────────────────────────────────────────────────────
// WAVE 4 — mock:D→real:D（生产部署）+ Audit（并行）
//
// 真实 schema 已就绪，最终生产部署 + 残余 mock 审计同时跑。
// ─────────────────────────────────────────────────────────────────────────────
phase('Wave 4 — mock:D→real:D (Deploy) + Audit')
log('🚀 Wave 4: 最终生产部署 + 残余 mock 审计同时启动')

const [realDeploy, auditResult] = await parallel([

  // ── wave4-E: real:D → real Deploy（生产） ────────────────────────────────
  () => agent(
    `You are the Vercel deployment agent (Wave 4 — final production deploy).

All inputs are now REAL. Deploy to production and run full smoke checks.

Plugin source: https://github.com/vercel/vercel-plugin
MCP tools: deploy_to_vercel, list_projects, get_project, get_deployment,
           get_deployment_build_logs, get_runtime_logs, get_runtime_errors,
           search_vercel_documentation, list_teams, web_fetch_vercel_url.

REAL Backend:    ${JSON.stringify(realBackend, null, 2)}
REAL Frontend:   ${JSON.stringify(realFrontend, null, 2)}
REAL DB Schema:  ${JSON.stringify(realDbSchema, null, 2)}

Wave 1 smoke deploy reference (use env vars already set, skip re-setting):
${JSON.stringify(mockBasedDeploy, null, 2)}

Steps:
1. Update vercel.json if delta changes from Wave 2-3 require it.
2. Confirm env vars are correct (SUPABASE_URL, SUPABASE_ANON_KEY,
   SUPABASE_SERVICE_ROLE_KEY, ANTHROPIC_API_KEY=claude-sonnet-5).
3. Deploy to PRODUCTION (public) via deploy_to_vercel.
4. Poll get_deployment until state=READY.
5. Full smoke check: GET / → 200; POST /api/chat → SSE stream starts.
6. get_runtime_errors — confirm zero cold-start failures.
7. Return { deploymentUrl, envVarsSet, smokeCheckResults, runtimeErrors }.`,
    {
      label: 'real:ALL→real:deploy-prod',
      phase: 'Wave 4 — mock:D→real:D (Deploy) + Audit',
      schema: {
        type: 'object',
        properties: {
          deploymentUrl:     { type: 'string' },
          envVarsSet:        { type: 'array', items: { type: 'string' } },
          smokeCheckResults: { type: 'array', items: { type: 'string' } },
          runtimeErrors:     { type: 'array', items: { type: 'string' } },
        },
        required: ['deploymentUrl', 'envVarsSet', 'smokeCheckResults', 'runtimeErrors'],
      },
    }
  ),

  // ── wave4-audit: 残余 mock 审计 ──────────────────────────────────────────
  () => agent(
    `You are the mock-residue auditor.

All four mock→real waves have completed. Scan the entire codebase for any
remaining mock artifacts that were not replaced.

Scan targets:
  - Source files: grep/rg for 'mock:', 'MOCK_', '// FIXME: replace',
    'TODO: replace with real', hard-coded fixture values that match the
    MOCK_DB_CONTEXT table names (users/posts/comments/sessions/notifications).
  - vercel.json, .env*, types/supabase.ts — check for placeholder values.
  - Migration files — check for any mock-seeded data rows.

Wave 1 mock contract shapes (use as detection fingerprints):
  MOCK_DB_CONTEXT tables:  ${JSON.stringify(MOCK_DB_CONTEXT.tables)}
  MOCK_FRONTEND designTokens primary color: #6366f1
  MOCK_BACKEND apiRoutes:  ${JSON.stringify(MOCK_BACKEND_RESULT.apiRoutes)}
  MOCK_DB_SCHEMA migrations: ${JSON.stringify(MOCK_DB_SCHEMA.migrationsApplied)}

For each finding, report { file, line, snippet, severity: 'critical'|'warning'|'info' }.
Return { residualMocks, criticalCount, allClear }.`,
    {
      label: 'audit:mock-residue',
      phase: 'Wave 4 — mock:D→real:D (Deploy) + Audit',
      schema: {
        type: 'object',
        properties: {
          residualMocks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                file:     { type: 'string' },
                line:     { type: 'number' },
                snippet:  { type: 'string' },
                severity: { type: 'string', enum: ['critical', 'warning', 'info'] },
              },
              required: ['file', 'line', 'snippet', 'severity'],
            },
          },
          criticalCount: { type: 'number' },
          allClear:      { type: 'boolean' },
        },
        required: ['residualMocks', 'criticalCount', 'allClear'],
      },
    }
  ),
])

log(`✅ Wave 4 done — deployed: ${realDeploy.deploymentUrl} | audit: ${auditResult.allClear ? '✅ all clear' : `⚠️ ${auditResult.criticalCount} critical residuals`}`)

// ─────────────────────────────────────────────────────────────────────────────
// Final return — 全部 wave 产出汇总回父会话
// ─────────────────────────────────────────────────────────────────────────────
return {
  // Wave 1 产出（含 mock-based 初始结果 + 首轮 smoke deploy）
  wave1: {
    realDbContext,
    mockBasedFrontend,
    mockBasedBackend,
    mockBasedDbSchema,
    mockBasedDeploy,
  },
  // Wave 2-3 产出（真实替换结果）
  wave2: { realFrontend, realBackend },
  wave3: { realDbSchema },
  // Wave 4 最终产出
  wave4: { realDeploy, auditResult },
  // 快速访问最关键字段
  summary: {
    deploymentUrl:  realDeploy.deploymentUrl,
    smokeDeployUrl: mockBasedDeploy.smokeDeployUrl,
    tablesInProd:   realDbSchema.tablesNow,
    auditAllClear:  auditResult.allClear,
    residuals:      auditResult.criticalCount,
  },
}

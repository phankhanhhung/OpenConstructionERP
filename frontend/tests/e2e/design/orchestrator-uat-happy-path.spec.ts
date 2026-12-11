import { test, expect, type Route } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

type SkillLevel = 'basic' | 'competent' | 'expert';

type RequiredSkill = {
  skill_code: string;
  min_level: SkillLevel;
};

type WorkPackage = {
  id: string;
  project_id: string;
  code: string;
  name: string;
  selector: Record<string, unknown>;
  method: Record<string, unknown>;
  required_skills: RequiredSkill[];
  estimate_rules: string[];
  condition_ids: string[];
  revision_id: string | null;
  metadata: Record<string, unknown>;
};

type Assignment = {
  id: string;
  work_package_id: string;
  unit_kind: 'person' | 'crew' | 'team';
  resource_id: string | null;
  label: string;
  role: string;
  headcount: string;
  allocation_percent: number;
  required_level: SkillLevel;
  required_skills: RequiredSkill[];
  metadata: Record<string, unknown>;
};

const PROJECT_ID = 'uat-project-001';
const PROJECT_NAME = 'UAT Design Project';
const TOKEN = 'eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiJ1YXQtdXNlci0xIiwicm9sZSI6ImFkbWluIiwiZW1haWwiOiJkZW1vQG9wZW5jb25zdHJ1Y3Rpb25lcnAuY29tIn0.x';

const SCREENSHOTS_DIR = path.resolve(process.cwd(), '..', 'docs', 'design', 'mockups', 'uat');

const RESOURCES = [
  {
    id: 'res-crew-1',
    code: 'CR001',
    name: 'Đội cốt thép A',
    resource_type: 'crew',
    home_project_id: PROJECT_ID,
    contact_id: null,
    default_cost_rate: 100,
    currency: 'VND',
    status: 'active',
    avatar_url: null,
    notes: '',
    metadata: {},
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
];

const SKILLS = [
  {
    id: 'sk-1',
    code: 'rebar_install',
    name: 'Lắp dựng cốt thép',
    category: 'trade',
    description: '',
    metadata: {},
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'sk-2',
    code: 'concrete_cast',
    name: 'Đổ bê tông',
    category: 'trade',
    description: '',
    metadata: {},
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
];

const EXECUTION_MODEL = {
  schema: 'ddc-execution-model/1' as const,
  conditions: [],
  chains: [],
  methods: [],
  mappings: [],
  global_conditions: [],
  policy: { mode: 'preview_only' as const },
};

function nowIso(): string {
  return new Date().toISOString();
}

function makeDefaultMethod(id: string, label: string, factor = '1', mode: '1' | '3' = '3'): Record<string, unknown> {
  return {
    id,
    label,
    factor,
    mode,
    components: mode === '1'
      ? [{
          id: 'main_option',
          label: 'Main option',
          required: true,
          selected_option_id: 'default',
          options: [{ id: 'default', label: 'Default', factor }],
        }]
      : [],
    chains: [],
  };
}

function makeWorkPackage(partial: Partial<WorkPackage> & Pick<WorkPackage, 'id' | 'code' | 'name'>): WorkPackage {
  return {
    id: partial.id,
    project_id: PROJECT_ID,
    code: partial.code,
    name: partial.name,
    selector: partial.selector ?? { ifc_class: ['IfcWall'] },
    method: partial.method ?? makeDefaultMethod('default_method', 'Default method'),
    required_skills: partial.required_skills ?? [],
    estimate_rules: partial.estimate_rules ?? [],
    condition_ids: partial.condition_ids ?? [],
    revision_id: null,
    metadata: partial.metadata ?? {},
  };
}

function skillRank(level: string): number {
  if (level === 'expert') return 3;
  if (level === 'competent') return 2;
  return 1;
}

function parseAssignments(raw: unknown, workPackageId: string): Assignment[] {
  const rows = Array.isArray(raw) ? raw : [];
  return rows.map((row, i) => {
    const obj = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
    const requiredSkills = Array.isArray(obj.required_skills) ? obj.required_skills : [];
    return {
      id: `as-${workPackageId}-${i + 1}`,
      work_package_id: workPackageId,
      unit_kind: obj.unit_kind === 'person' || obj.unit_kind === 'team' ? obj.unit_kind : 'crew',
      resource_id: typeof obj.resource_id === 'string' && obj.resource_id ? obj.resource_id : null,
      label: typeof obj.label === 'string' ? obj.label : '',
      role: typeof obj.role === 'string' ? obj.role : '',
      headcount: typeof obj.headcount === 'string' ? obj.headcount : '1',
      allocation_percent: typeof obj.allocation_percent === 'number' ? obj.allocation_percent : 100,
      required_level: obj.required_level === 'basic' || obj.required_level === 'expert' ? obj.required_level : 'competent',
      required_skills: requiredSkills
        .filter((s): s is RequiredSkill => !!s && typeof s === 'object' && typeof (s as RequiredSkill).skill_code === 'string')
        .map((s) => ({
          skill_code: String(s.skill_code),
          min_level: s.min_level === 'basic' || s.min_level === 'expert' ? s.min_level : 'competent',
        })),
      metadata: typeof obj.metadata === 'object' && obj.metadata ? (obj.metadata as Record<string, unknown>) : {},
    };
  });
}

test('UAT happy path: orchestration workspace work-package flow', async ({ page }) => {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

  const state: {
    workPackages: WorkPackage[];
    assignmentsByWp: Record<string, Assignment[]>;
    executionModel: typeof EXECUTION_MODEL;
  } = {
    workPackages: [
      makeWorkPackage({
        id: 'wp-wall',
        code: 'wall_pkg',
        name: 'Wall package',
        selector: { ifc_class: ['IfcWall'], type_key_prefix: ['wall/ext'] },
        method: makeDefaultMethod('cast_wall', 'Cast wall', '1.05', '3'),
        estimate_rules: ['wall_ext'],
      }),
      makeWorkPackage({
        id: 'wp-column',
        code: 'column_pkg',
        name: 'Column package',
        selector: { ifc_class: ['IfcColumn'] },
        method: makeDefaultMethod('cast_column', 'Cast column', '1.10', '3'),
        estimate_rules: ['column'],
      }),
    ],
    assignmentsByWp: {
      'wp-wall': [],
      'wp-column': [],
    },
    executionModel: EXECUTION_MODEL,
  };

  const json = (route: Route, data: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const type = req.resourceType();
    if (type !== 'xhr' && type !== 'fetch') {
      return route.continue();
    }
    const url = new URL(req.url());
    const method = req.method();
    const pathname = url.pathname;
    const p = pathname.startsWith('/api') ? pathname.slice(4) : pathname;

    if ((p === '/v1/users/me/' || p === '/v1/users/me') && method === 'GET') {
      return json(route, { id: 'uat-user-1', email: 'demo@openconstructionerp.com', role: 'admin', full_name: 'UAT Admin' });
    }
    if (p === '/v1/modules/' && method === 'GET') {
      return json(route, [{ name: 'oe_design', enabled: true, is_core: false }]);
    }
    if (p === '/v1/module-packages/ui-entries' && method === 'GET') {
      return json(route, []);
    }
    if (p === '/v1/solution-packages/' && method === 'GET') {
      return json(route, {
        packages: [],
        modules: [],
        state: { installed: [], optional: [], modules: {}, packaged: false, focus_pack: null, core_modules: [] },
      });
    }
    if (p === '/v1/market/' && method === 'GET') {
      return json(route, {
        profile: {
          primary: null,
          extra_markets: [],
          company_type: null,
          standards: { classification: 'din276', measurement: 'ifc', contract_family: 'fidic', tax_profile: 'vat', units: 'metric' },
          keep_modules: [],
        },
        derived: false,
        markets: [],
        expanded_markets: [],
        all_markets: true,
        hidden_modules: [],
        module_markets: {},
        packs: [],
        units_system: 'both',
        standards: {},
        options: { standards: [], contract_forms: [] },
        rule_sets: [],
        can_edit: true,
      });
    }
    if (p.startsWith('/v1/partner-pack/current') && method === 'GET') {
      return json(route, { active: false });
    }
    if (p === '/v1/partner-pack/installed' && method === 'GET') {
      return json(route, { active_slug: null, installed: [] });
    }

    if (p === `/v1/projects/${PROJECT_ID}` && method === 'GET') {
      return json(route, { id: PROJECT_ID, name: PROJECT_NAME });
    }
    if (p === `/v1/projects/${PROJECT_ID}/profile` && method === 'GET') {
      return json(route, {
        profile: {
          project_id: PROJECT_ID,
          preset: 'default',
          activity: [],
          phases: [],
          role: null,
          size: null,
          region: null,
          language: null,
          extensions_enabled: [],
          focus_mode_enabled: false,
          setup_completion: {},
        },
        modules: [],
        enabled_count: 0,
        must_count: 0,
      });
    }

    if (p === `/v1/design/projects/${PROJECT_ID}/access` && method === 'GET') {
      return json(route, { can_accept: true, currency: 'VND', lock: null });
    }
    if (p === `/v1/design/projects/${PROJECT_ID}/revisions` && method === 'GET') {
      return json(route, { items: [] });
    }

    if (p === `/v1/design/projects/${PROJECT_ID}/work-packages` && method === 'GET') {
      return json(route, { items: state.workPackages, total: state.workPackages.length });
    }
    if (p === `/v1/design/projects/${PROJECT_ID}/work-packages` && method === 'POST') {
      const body = req.postDataJSON() as { document: Record<string, unknown> };
      const doc = body.document;
      const next = makeWorkPackage({
        id: `wp-${state.workPackages.length + 1}`,
        code: String(doc.code ?? `wp_${state.workPackages.length + 1}`),
        name: String(doc.name ?? `Work Package ${state.workPackages.length + 1}`),
        selector: (doc.selector as Record<string, unknown>) ?? { ifc_class: ['IfcWall'] },
        method: (doc.method as Record<string, unknown>) ?? makeDefaultMethod('default_method', 'Default method'),
        required_skills: Array.isArray(doc.required_skills) ? (doc.required_skills as RequiredSkill[]) : [],
        estimate_rules: Array.isArray(doc.estimate_rules) ? (doc.estimate_rules as string[]) : [],
        condition_ids: Array.isArray(doc.condition_ids) ? (doc.condition_ids as string[]) : [],
      });
      state.workPackages.push(next);
      state.assignmentsByWp[next.id] = [];
      return json(route, next, 201);
    }
    if (p === `/v1/design/projects/${PROJECT_ID}/work-packages/bootstrap-ifc` && method === 'POST') {
      return json(route, { items: state.workPackages, total: state.workPackages.length });
    }

    const wpPut = p.match(new RegExp(`^/v1/design/projects/${PROJECT_ID}/work-packages/([^/]+)$`));
    if (wpPut && method === 'PUT') {
      const workPackageId = wpPut[1]!;
      const body = req.postDataJSON() as { document: Record<string, unknown> };
      const doc = body.document;
      const idx = state.workPackages.findIndex((wp) => wp.id === workPackageId);
      if (idx >= 0) {
        state.workPackages[idx] = {
          ...state.workPackages[idx]!,
          code: String(doc.code ?? state.workPackages[idx]!.code),
          name: String(doc.name ?? state.workPackages[idx]!.name),
          selector: (doc.selector as Record<string, unknown>) ?? state.workPackages[idx]!.selector,
          method: (doc.method as Record<string, unknown>) ?? state.workPackages[idx]!.method,
          required_skills: Array.isArray(doc.required_skills)
            ? (doc.required_skills as RequiredSkill[])
            : state.workPackages[idx]!.required_skills,
          estimate_rules: Array.isArray(doc.estimate_rules) ? (doc.estimate_rules as string[]) : state.workPackages[idx]!.estimate_rules,
          condition_ids: Array.isArray(doc.condition_ids) ? (doc.condition_ids as string[]) : state.workPackages[idx]!.condition_ids,
          metadata: (doc.metadata as Record<string, unknown>) ?? state.workPackages[idx]!.metadata,
        };
        return json(route, state.workPackages[idx]);
      }
      return json(route, { detail: 'not found' }, 404);
    }

    const wpPreview = p.match(new RegExp(`^/v1/design/projects/${PROJECT_ID}/work-packages/([^/]+)/preview$`));
    if (wpPreview && method === 'GET') {
      const workPackageId = wpPreview[1]!;
      const wp = state.workPackages.find((x) => x.id === workPackageId);
      const factor = String((wp?.method as { factor?: string } | undefined)?.factor ?? '1');
      return json(route, {
        work_package_id: workPackageId,
        revision_id: null,
        selection: { elements: 12, ifc_classes: ['IfcWall'], sums: { area_m2: '320.0000' }, present_counts: { area_m2: 12 } },
        method_factor: factor,
        base_total: '1000000000.0000',
        adjusted_total: '1180000000.0000',
        delta_total: '180000000.0000',
        positions_covered: 5,
        estimate_rules: wp?.estimate_rules ?? [],
      });
    }

    const wpResources = p.match(new RegExp(`^/v1/design/projects/${PROJECT_ID}/work-packages/([^/]+)/resources$`));
    if (wpResources && method === 'GET') {
      const workPackageId = wpResources[1]!;
      const rows = state.assignmentsByWp[workPackageId] ?? [];
      return json(route, { items: rows, total: rows.length });
    }
    if (wpResources && method === 'PUT') {
      const workPackageId = wpResources[1]!;
      const body = req.postDataJSON() as { assignments: unknown[] };
      const next = parseAssignments(body.assignments, workPackageId);
      state.assignmentsByWp[workPackageId] = next;
      return json(route, { items: next, total: next.length });
    }

    const wpEligibility = p.match(new RegExp(`^/v1/design/projects/${PROJECT_ID}/work-packages/([^/]+)/eligibility$`));
    if (wpEligibility && method === 'GET') {
      const workPackageId = wpEligibility[1]!;
      const wp = state.workPackages.find((x) => x.id === workPackageId) ?? null;
      const rows = state.assignmentsByWp[workPackageId] ?? [];
      const combinedRequired = new Map<string, SkillLevel>();
      for (const sk of wp?.required_skills ?? []) combinedRequired.set(sk.skill_code, sk.min_level);
      for (const row of rows) for (const sk of row.required_skills) combinedRequired.set(sk.skill_code, sk.min_level);
      const assignmentViews = rows.map((row) => {
        const resource = RESOURCES.find((r) => r.id === row.resource_id);
        const have = new Map<string, SkillLevel>([
          ['rebar_install', 'expert'],
          ['concrete_cast', 'competent'],
        ]);
        const missing = [...combinedRequired.entries()]
          .filter(([code, minLevel]) => skillRank(have.get(code) ?? 'basic') < skillRank(minLevel))
          .map(([code, minLevel]) => ({ skill_code: code, min_level: minLevel, have: have.get(code) ?? 'none' }));
        return {
          assignment_id: row.id,
          unit_kind: row.unit_kind,
          resource_id: row.resource_id,
          resource_name: resource?.name ?? row.label,
          role: row.role,
          required_level: row.required_level,
          eligible: missing.length === 0,
          missing_skills: missing,
        };
      });
      const eligibleCount = assignmentViews.filter((x) => x.eligible).length;
      return json(route, {
        work_package_id: workPackageId,
        required_skills: wp?.required_skills ?? [],
        assignments: assignmentViews,
        eligible_count: eligibleCount,
        ineligible_count: assignmentViews.length - eligibleCount,
      });
    }

    if (p === `/v1/design/projects/${PROJECT_ID}/work-packages/template-assist` && method === 'POST') {
      return json(route, {
        method: {
          id: 'night_shift_combo',
          label: 'Night shift combo',
          factor: '1.18',
          mode: '3',
          components: [
            {
              id: 'formwork_system',
              label: 'Formwork system',
              required: true,
              selected_option_id: 'steel_panel',
              options: [
                { id: 'plywood', label: 'Plywood', factor: '1.02' },
                { id: 'steel_panel', label: 'Steel panel', factor: '1.07' },
              ],
            },
          ],
          chains: [],
        },
        patch_notes: ['Applied night-shift productivity uplift'],
        warnings: [],
        usage: { provider: 'mock', model: 'mock-llm', tokens: 321 },
      });
    }

    if (p === `/v1/design/projects/${PROJECT_ID}/execution-model` && method === 'GET') {
      return json(route, { document: state.executionModel });
    }
    if (p === `/v1/design/projects/${PROJECT_ID}/execution-model` && method === 'PUT') {
      const body = req.postDataJSON() as { document: typeof EXECUTION_MODEL };
      state.executionModel = body.document;
      return json(route, { document: state.executionModel });
    }

    if (p.startsWith('/v1/resources/resources/') && method === 'GET') {
      return json(route, { items: RESOURCES, total: RESOURCES.length, offset: 0, limit: 500 });
    }
    if (p.startsWith('/v1/resources/skills/') && method === 'GET') {
      return json(route, SKILLS);
    }
    if (p === '/v1/processes/' && method === 'GET') {
      return json(route, {
        processes: [],
        total_ram_mb_estimate: 0,
        process_rss_mb: null,
        first_run_done: true,
      });
    }

    if (method === 'GET') return json(route, {});
    return json(route, { ok: true, at: nowIso() });
  });

  await page.addInitScript(
    ({ token, projectId, projectName }) => {
      localStorage.setItem('oe_access_token', token);
      localStorage.setItem('oe_refresh_token', token);
      localStorage.setItem('oe_remember', '1');
      localStorage.setItem('oe_user_email', 'demo@openconstructionerp.com');
      localStorage.setItem('oe_active_project', JSON.stringify({ id: projectId, name: projectName, boqId: null }));
      localStorage.setItem('oe_onboarding_completed', '1');
      localStorage.setItem('oe_welcome_dismissed', '1');
      localStorage.setItem('oe_tour_completed', '1');
      sessionStorage.setItem('oe_access_token', token);
      sessionStorage.setItem('oe_refresh_token', token);
    },
    { token: TOKEN, projectId: PROJECT_ID, projectName: PROJECT_NAME },
  );

  await page.goto(`/design/orchestrator?project=${PROJECT_ID}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('work-packages-panel')).toBeVisible({ timeout: 30_000 });
  await page.addStyleTag({ content: '*{animation:none!important;transition:none!important;}' });

  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'uat-01-workspace-initial.png'), fullPage: true });

  const createForm = page.locator('form').filter({ hasText: 'Create work package' });
  await createForm.getByLabel('Name').fill('Concrete core UAT');
  await createForm.getByLabel('IFC classes').fill('IfcColumn');
  await createForm.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByTestId('wp-item-concrete_core_uat')).toBeVisible();
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'uat-02-create-workpackage.png'), fullPage: true });

  await page.getByTestId('wp-item-concrete_core_uat').click();
  const grouping = page.getByTestId('wp-selector-editor');
  await grouping.getByLabel('Name').fill('Concrete core UAT tầng 1');
  await grouping.getByLabel('key_in (stable id csv)').fill('2fA81, 2fA82, 2fA83');
  await grouping.getByRole('button', { name: 'Save IFC grouping' }).click();
  await expect(page.getByText('Concrete core UAT tầng 1')).toBeVisible();
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'uat-03-ifc-grouping-editor.png'), fullPage: true });

  await page.getByRole('button', { name: 'Select all' }).click();
  const templateEditor = page.getByTestId('wp-template-editor');
  await templateEditor.getByLabel('AI instruction').fill('Tối ưu phương án thi công ban đêm, ưu tiên panel thép');
  await templateEditor.getByRole('button', { name: 'AI suggest from selection' }).click();
  await expect(templateEditor.getByLabel('Method id')).toHaveValue('night_shift_combo');
  await templateEditor.getByRole('button', { name: 'Apply to selected' }).click();
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'uat-04-ai-template-bulk-apply.png'), fullPage: true });

  await page.getByTestId('wp-item-column_pkg').click();
  const resources = page.getByTestId('wp-resources');
  await resources.getByRole('button', { name: 'Add assignment' }).click();
  await resources.getByLabel('Resource').selectOption('res-crew-1');
  await resources.getByLabel('Role').fill('Lắp dựng cốt thép');
  await resources.getByLabel('Required skills (code:level)').fill('rebar_install:competent');
  await resources.getByRole('button', { name: 'Save assignments' }).click();
  await expect(page.getByTestId('wp-eligibility')).toContainText('Eligible 1 / 1');
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'uat-05-resource-eligibility.png'), fullPage: true });
});

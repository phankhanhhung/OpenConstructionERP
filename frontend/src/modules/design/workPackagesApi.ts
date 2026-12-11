import { apiDelete, apiGet, apiPost, apiPut } from '@/shared/lib/api';

export interface WorkPackageDocument {
  code?: string;
  name: string;
  selector: Record<string, unknown>;
  method: Record<string, unknown>;
  required_skills?: Array<{ skill_code: string; min_level: 'basic' | 'competent' | 'expert' }>;
  estimate_rules?: string[];
  condition_ids?: string[];
  metadata?: Record<string, unknown>;
}

export interface WorkPackage {
  id: string;
  project_id: string;
  code: string;
  name: string;
  selector: Record<string, unknown>;
  method: Record<string, unknown>;
  required_skills: Array<{ skill_code: string; min_level: 'basic' | 'competent' | 'expert' }>;
  estimate_rules: string[];
  condition_ids: string[];
  revision_id: string | null;
  metadata: Record<string, unknown>;
}

export interface WorkPackageAssignment {
  id: string;
  work_package_id: string;
  unit_kind: 'person' | 'crew' | 'team';
  resource_id: string | null;
  label: string;
  role: string;
  headcount: string;
  allocation_percent: number;
  required_level: 'basic' | 'competent' | 'expert';
  required_skills: Array<{ skill_code: string; min_level: 'basic' | 'competent' | 'expert' }>;
  metadata: Record<string, unknown>;
}

export interface WorkPackagePreview {
  work_package_id: string;
  revision_id: string | null;
  selection: { elements: number; ifc_classes: string[]; sums: Record<string, string>; present_counts: Record<string, number> };
  method_factor: string;
  base_total: string;
  adjusted_total: string;
  delta_total: string;
  positions_covered: number;
  estimate_rules: string[];
}

export interface WorkPackageEligibility {
  work_package_id: string;
  required_skills: Array<{ skill_code: string; min_level: 'basic' | 'competent' | 'expert' }>;
  assignments: Array<{
    assignment_id: string;
    unit_kind: 'person' | 'crew' | 'team';
    resource_id: string | null;
    resource_name: string;
    role: string;
    required_level: 'basic' | 'competent' | 'expert';
    eligible: boolean;
    missing_skills: Array<{ skill_code: string; min_level: 'basic' | 'competent' | 'expert'; have: string }>;
  }>;
  eligible_count: number;
  ineligible_count: number;
}

export interface MethodTemplateSuggestion {
  method: Record<string, unknown>;
  patch_notes: string[];
  warnings: string[];
  usage: { provider: string; model: string | null; tokens: number };
}

export function listWorkPackages(projectId: string): Promise<{ items: WorkPackage[]; total: number }> {
  return apiGet<{ items: WorkPackage[]; total: number }>(`/v1/design/projects/${projectId}/work-packages`);
}

export function createWorkPackage(projectId: string, document: WorkPackageDocument): Promise<WorkPackage> {
  return apiPost<WorkPackage, { document: WorkPackageDocument }>(`/v1/design/projects/${projectId}/work-packages`, { document });
}

export function updateWorkPackage(projectId: string, workPackageId: string, document: WorkPackageDocument): Promise<WorkPackage> {
  return apiPut<WorkPackage, { document: WorkPackageDocument }>(
    `/v1/design/projects/${projectId}/work-packages/${workPackageId}`,
    { document },
  );
}

export function deleteWorkPackage(projectId: string, workPackageId: string): Promise<void> {
  return apiDelete(`/v1/design/projects/${projectId}/work-packages/${workPackageId}`);
}

export function bootstrapWorkPackages(
  projectId: string,
  template?: { method?: Record<string, unknown>; required_skills?: Array<{ skill_code: string; min_level: 'basic' | 'competent' | 'expert' }>; condition_ids?: string[] },
): Promise<{ items: WorkPackage[]; total: number }> {
  return apiPost<{ items: WorkPackage[]; total: number }, { template?: unknown }>(
    `/v1/design/projects/${projectId}/work-packages/bootstrap-ifc`,
    template ? { template } : {},
  );
}

export function previewWorkPackage(projectId: string, workPackageId: string): Promise<WorkPackagePreview> {
  return apiGet<WorkPackagePreview>(`/v1/design/projects/${projectId}/work-packages/${workPackageId}/preview`);
}

export function listWorkPackageResources(projectId: string, workPackageId: string): Promise<{ items: WorkPackageAssignment[]; total: number }> {
  return apiGet<{ items: WorkPackageAssignment[]; total: number }>(
    `/v1/design/projects/${projectId}/work-packages/${workPackageId}/resources`,
  );
}

export function setWorkPackageResources(
  projectId: string,
  workPackageId: string,
  assignments: Array<{
    unit_kind: 'person' | 'crew' | 'team';
    resource_id?: string | null;
    label?: string;
    role?: string;
    headcount?: string;
    allocation_percent?: number;
    required_level?: 'basic' | 'competent' | 'expert';
    required_skills?: Array<{ skill_code: string; min_level: 'basic' | 'competent' | 'expert' }>;
    metadata?: Record<string, unknown>;
  }>,
): Promise<{ items: WorkPackageAssignment[]; total: number }> {
  return apiPut<{ items: WorkPackageAssignment[]; total: number }, { assignments: unknown[] }>(
    `/v1/design/projects/${projectId}/work-packages/${workPackageId}/resources`,
    { assignments },
  );
}

export function fetchWorkPackageEligibility(projectId: string, workPackageId: string): Promise<WorkPackageEligibility> {
  return apiGet<WorkPackageEligibility>(`/v1/design/projects/${projectId}/work-packages/${workPackageId}/eligibility`);
}

export function suggestWorkPackageTemplate(
  projectId: string,
  payload: { instruction: string; selected_work_package_ids: string[]; selected_element_keys?: string[] },
): Promise<MethodTemplateSuggestion> {
  return apiPost<MethodTemplateSuggestion, typeof payload>(
    `/v1/design/projects/${projectId}/work-packages/template-assist`,
    payload,
  );
}

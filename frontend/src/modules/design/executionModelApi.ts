import { apiGet, apiPut } from '@/shared/lib/api';

export interface ExecutionModelDocument {
  schema: 'ddc-execution-model/1';
  conditions: Array<Record<string, unknown>>;
  chains: Array<Record<string, unknown>>;
  methods: Array<Record<string, unknown>>;
  mappings: Array<Record<string, unknown>>;
  global_conditions: string[];
  policy: { mode: 'preview_only' | 'advisory' };
}

export function getExecutionModel(projectId: string): Promise<{ document: ExecutionModelDocument }> {
  return apiGet<{ document: ExecutionModelDocument }>(`/v1/design/projects/${projectId}/execution-model`);
}

export function saveExecutionModel(projectId: string, document: ExecutionModelDocument): Promise<{ document: ExecutionModelDocument }> {
  return apiPut<{ document: ExecutionModelDocument }, { document: ExecutionModelDocument }>(
    `/v1/design/projects/${projectId}/execution-model`,
    { document },
  );
}

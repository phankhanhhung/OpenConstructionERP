import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Boxes, CheckSquare, Plus, RefreshCw, Sparkles, Square, Users } from 'lucide-react';
import { Badge, Button, Card, CardHeader, ErrorState, Skeleton } from '@/shared/ui';
import { getErrorMessage } from '@/shared/lib/api';
import { listResources, listSkills, type Resource, type Skill } from '@/features/resources/api';
import { getExecutionModel, saveExecutionModel, type ExecutionModelDocument } from './executionModelApi';
import {
  bootstrapWorkPackages,
  createWorkPackage,
  fetchWorkPackageEligibility,
  listWorkPackageResources,
  listWorkPackages,
  previewWorkPackage,
  setWorkPackageResources,
  suggestWorkPackageTemplate,
  updateWorkPackage,
  type WorkPackage,
} from './workPackagesApi';
import { buildCreateDocument, methodFactor, parseCsv, parseSkillsCsv, skillsToCsv } from './data/workPackages';

type DraftAssign = {
  unit_kind: 'person' | 'crew' | 'team';
  resource_id: string;
  label: string;
  role: string;
  headcount: string;
  allocation_percent: number;
  required_level: 'basic' | 'competent' | 'expert';
  required_skills: string;
};

const emptyAssign = (): DraftAssign => ({
  unit_kind: 'person',
  resource_id: '',
  label: '',
  role: '',
  headcount: '1',
  allocation_percent: 100,
  required_level: 'competent',
  required_skills: '',
});

type DraftMethod = {
  id: string;
  label: string;
  factor: string;
  mode: '1' | '3';
  componentsJson: string;
  chainsJson: string;
};

const emptyMethod = (): DraftMethod => ({ id: '', label: '', factor: '1', mode: '3', componentsJson: '[]', chainsJson: '[]' });

type SelectorDraft = {
  ifcClass: string;
  typeKeyPrefix: string;
  typeKeyNotPrefix: string;
  keyMatches: string;
  keyIn: string;
  materialContains: string;
  storey: string;
  phase: string;
};

const emptySelectorDraft = (): SelectorDraft => ({
  ifcClass: '',
  typeKeyPrefix: '',
  typeKeyNotPrefix: '',
  keyMatches: '',
  keyIn: '',
  materialContains: '',
  storey: '',
  phase: '',
});

function selectorToDraft(selector: Record<string, unknown> | null | undefined): SelectorDraft {
  if (!selector || typeof selector !== 'object') return emptySelectorDraft();
  return {
    ifcClass: parseCsv(String((selector.ifc_class as string[] | undefined)?.join(',') ?? '')).join(', '),
    typeKeyPrefix: parseCsv(String((selector.type_key_prefix as string[] | undefined)?.join(',') ?? '')).join(', '),
    typeKeyNotPrefix: parseCsv(String((selector.type_key_not_prefix as string[] | undefined)?.join(',') ?? '')).join(', '),
    keyMatches: String(selector.key_matches ?? ''),
    keyIn: parseCsv(String((selector.key_in as string[] | undefined)?.join(',') ?? '')).join(', '),
    materialContains: parseCsv(String((selector.material_contains as string[] | undefined)?.join(',') ?? '')).join(', '),
    storey: String(selector.storey ?? ''),
    phase: parseCsv(String((selector.phase as string[] | undefined)?.join(',') ?? '')).join(', '),
  };
}

function draftToSelector(draft: SelectorDraft): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const ifcClass = parseCsv(draft.ifcClass);
  const typeKeyPrefix = parseCsv(draft.typeKeyPrefix);
  const typeKeyNotPrefix = parseCsv(draft.typeKeyNotPrefix);
  const keyIn = parseCsv(draft.keyIn);
  const materialContains = parseCsv(draft.materialContains);
  const phase = parseCsv(draft.phase);
  if (ifcClass.length) out.ifc_class = ifcClass;
  if (typeKeyPrefix.length) out.type_key_prefix = typeKeyPrefix;
  if (typeKeyNotPrefix.length) out.type_key_not_prefix = typeKeyNotPrefix;
  if (draft.keyMatches.trim()) out.key_matches = draft.keyMatches.trim();
  if (keyIn.length) out.key_in = keyIn;
  if (materialContains.length) out.material_contains = materialContains;
  if (draft.storey.trim()) out.storey = draft.storey.trim();
  if (phase.length) out.phase = phase;
  if (!Object.keys(out).length) out.ifc_class = ['IfcWall'];
  return out;
}

function methodToDraft(method: Record<string, unknown> | null | undefined): DraftMethod {
  if (!method || typeof method !== 'object') return emptyMethod();
  return {
    id: String(method.id ?? ''),
    label: String(method.label ?? ''),
    factor: String(method.factor ?? '1'),
    mode: String(method.mode ?? '3') === '1' ? '1' : '3',
    componentsJson: JSON.stringify(Array.isArray(method.components) ? method.components : [], null, 2),
    chainsJson: JSON.stringify(Array.isArray(method.chains) ? method.chains : [], null, 2),
  };
}

function draftToMethod(draft: DraftMethod): Record<string, unknown> {
  let components: unknown[] = [];
  let chains: unknown[] = [];
  try {
    const parsed = JSON.parse(draft.componentsJson || '[]');
    components = Array.isArray(parsed) ? parsed : [];
  } catch {
    components = [];
  }
  try {
    const parsed = JSON.parse(draft.chainsJson || '[]');
    chains = Array.isArray(parsed) ? parsed : [];
  } catch {
    chains = [];
  }
  return {
    id: draft.id.trim(),
    label: draft.label.trim(),
    factor: draft.factor.trim() || '1',
    mode: draft.mode || '3',
    components,
    chains,
  };
}

export function WorkPackagesPanel({
  projectId,
  canManage,
  selectedElementKeys,
}: {
  projectId: string;
  canManage: boolean;
  selectedElementKeys?: string[];
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [form, setForm] = useState({
    name: '',
    ifcClasses: 'IfcWall',
    typeKeyPrefixes: '',
    estimateRules: '',
    methodLabel: '',
    methodFactor: '1',
    methodMode: '3' as '1' | '3',
    requiredSkills: '',
    conditionIds: '',
  });
  const [rows, setRows] = useState<DraftAssign[]>([]);
  const [bulkSkills, setBulkSkills] = useState('');
  const [bulkConditionIds, setBulkConditionIds] = useState('');
  const [methodDraft, setMethodDraft] = useState<DraftMethod>(emptyMethod());
  const [selectorDraft, setSelectorDraft] = useState<SelectorDraft>(emptySelectorDraft());
  const [editMeta, setEditMeta] = useState({ name: '', estimateRules: '', requiredSkills: '', conditionIds: '' });
  const [aiInstruction, setAiInstruction] = useState('');
  const [masterJson, setMasterJson] = useState('');

  const listQ = useQuery({ queryKey: ['design-work-packages', projectId], queryFn: () => listWorkPackages(projectId) });
  const resourcesQ = useQuery({
    queryKey: ['design-work-packages-resources', projectId],
    queryFn: () => listResources({ project_id: projectId, status: 'active', limit: 500 }),
  });
  const skillsQ = useQuery({ queryKey: ['design-work-packages-skills'], queryFn: () => listSkills({ limit: 500 }) });
  const masterQ = useQuery({
    queryKey: ['design-execution-model', projectId],
    queryFn: () => getExecutionModel(projectId),
  });

  const items = listQ.data?.items ?? [];
  useEffect(() => {
    if (!items.length) setPicked('');
    else if (!items.some((w) => w.id === picked)) setPicked(items[0]!.id);
  }, [items, picked]);

  useEffect(() => {
    const ids = new Set(items.map((w) => w.id));
    setSelectedIds((cur) => cur.filter((id) => ids.has(id)));
  }, [items]);

  useEffect(() => {
    if (!masterQ.data?.document) return;
    setMasterJson(JSON.stringify(masterQ.data.document, null, 2));
  }, [masterQ.data]);

  const selected = useMemo(() => items.find((w) => w.id === picked) ?? null, [items, picked]);
  useEffect(() => {
    setMethodDraft(methodToDraft((selected?.method as Record<string, unknown>) ?? null));
    setSelectorDraft(selectorToDraft((selected?.selector as Record<string, unknown>) ?? null));
    setEditMeta({
      name: selected?.name ?? '',
      estimateRules: (selected?.estimate_rules ?? []).join(', '),
      requiredSkills: skillsToCsv(selected?.required_skills ?? []),
      conditionIds: (selected?.condition_ids ?? []).join(', '),
    });
  }, [selected?.id]);

  const previewQ = useQuery({
    queryKey: ['design-work-package-preview', projectId, picked],
    queryFn: () => previewWorkPackage(projectId, picked),
    enabled: !!picked,
  });
  const assignmentQ = useQuery({
    queryKey: ['design-work-package-resources-lines', projectId, picked],
    queryFn: () => listWorkPackageResources(projectId, picked),
    enabled: !!picked,
  });
  const eligibilityQ = useQuery({
    queryKey: ['design-work-package-eligibility', projectId, picked],
    queryFn: () => fetchWorkPackageEligibility(projectId, picked),
    enabled: !!picked,
  });

  useEffect(() => {
    if (!assignmentQ.data) return;
    setRows(
      assignmentQ.data.items.map((a) => ({
        unit_kind: a.unit_kind,
        resource_id: a.resource_id ?? '',
        label: a.label,
        role: a.role,
        headcount: a.headcount,
        allocation_percent: a.allocation_percent,
        required_level: a.required_level,
        required_skills: skillsToCsv(a.required_skills),
      })),
    );
  }, [assignmentQ.data]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['design-work-packages', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['design-work-package-preview', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['design-work-package-resources-lines', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['design-work-package-eligibility', projectId] });
  };

  const create = useMutation({
    mutationFn: () => createWorkPackage(projectId, buildCreateDocument(form)),
    onSuccess: (wp) => {
      setPicked(wp.id);
      setForm((s) => ({
        ...s,
        name: '',
        typeKeyPrefixes: '',
        estimateRules: '',
        methodLabel: '',
        methodFactor: '1',
        methodMode: '3',
        requiredSkills: '',
        conditionIds: '',
      }));
    },
    onSettled: refresh,
  });
  const bootstrap = useMutation({ mutationFn: () => bootstrapWorkPackages(projectId), onSettled: refresh });
  const saveAssignments = useMutation({
    mutationFn: () =>
      setWorkPackageResources(
        projectId,
        picked,
        rows.map((r) => ({
          unit_kind: r.unit_kind,
          resource_id: r.resource_id || undefined,
          label: r.label || undefined,
          role: r.role || undefined,
          headcount: r.headcount || '1',
          allocation_percent: r.allocation_percent,
          required_level: r.required_level,
          required_skills: parseSkillsCsv(r.required_skills),
        })),
      ),
    onSettled: refresh,
  });
  const applyBulk = useMutation({
    mutationFn: async () => {
      const selectedSet = new Set(selectedIds);
      const targets = items.filter((w) => selectedSet.has(w.id));
      const parsedSkills = bulkSkills.trim() ? parseSkillsCsv(bulkSkills) : null;
      const parsedConditions = bulkConditionIds.trim() ? parseCsv(bulkConditionIds) : null;
      const method = draftToMethod(methodDraft);
      await Promise.all(
        targets.map((wp) =>
          updateWorkPackage(projectId, wp.id, {
            code: wp.code,
            name: wp.name,
            selector: wp.selector,
            estimate_rules: wp.estimate_rules,
            required_skills: parsedSkills ?? wp.required_skills,
            condition_ids: parsedConditions ?? wp.condition_ids,
            metadata: wp.metadata,
            method,
          }),
        ),
      );
    },
    onSettled: refresh,
  });
  const saveSelected = useMutation({
    mutationFn: async () => {
      if (!selected) return;
      const method = draftToMethod(methodDraft);
      await updateWorkPackage(projectId, selected.id, {
        code: selected.code,
        name: editMeta.name.trim() || selected.name,
        selector: draftToSelector(selectorDraft),
        estimate_rules: parseCsv(editMeta.estimateRules),
        required_skills: parseSkillsCsv(editMeta.requiredSkills),
        condition_ids: parseCsv(editMeta.conditionIds),
        metadata: selected.metadata,
        method,
      });
    },
    onSettled: refresh,
  });
  const aiSuggest = useMutation({
    mutationFn: () =>
      suggestWorkPackageTemplate(projectId, {
        instruction: aiInstruction.trim(),
        selected_work_package_ids: selectedIds,
        selected_element_keys: selectedElementKeys ?? [],
      }),
    onSuccess: (res) => {
      setMethodDraft(methodToDraft(res.method));
    },
  });
  const saveMaster = useMutation({
    mutationFn: () => saveExecutionModel(projectId, { ...(JSON.parse(masterJson) as ExecutionModelDocument) }),
    onSuccess: (res) => {
      setMasterJson(JSON.stringify(res.document, null, 2));
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['design-execution-model', projectId] }),
  });

  const toggleSelected = (id: string) => {
    setSelectedIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  };

  if (listQ.isLoading) return <Skeleton className="h-56 w-full" />;
  if (listQ.isError) {
    return <ErrorState title="Work packages could not be loaded" hint={getErrorMessage(listQ.error)} onRetry={() => listQ.refetch()} />;
  }

  const skills = skillsQ.data ?? [];
  const resources = resourcesQ.data?.items ?? [];
  const hasSelection = selectedIds.length > 0;
  return (
    <Card padding="none" data-testid="work-packages-panel">
      <CardHeader
        className="px-4 pt-4 pb-3"
        title={t('design.work_packages.title', { defaultValue: 'Work packages (IFC)' })}
        subtitle={t('design.work_packages.subtitle', { defaultValue: 'Group IFC elements, bind one execution method, and assign resources with skill requirements.' })}
      />
      <div className="grid gap-4 px-4 pb-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              icon={<RefreshCw size={16} />}
              loading={bootstrap.isPending}
              disabled={!canManage}
              onClick={() => bootstrap.mutate()}
              data-testid="wp-bootstrap"
            >
              {t('design.work_packages.bootstrap', { defaultValue: 'Bootstrap from IFC classes' })}
            </Button>
            <Button variant="secondary" size="sm" icon={<CheckSquare size={14} />} onClick={() => setSelectedIds(items.map((w) => w.id))}>
              {t('design.work_packages.select_all', { defaultValue: 'Select all' })}
            </Button>
            <Button variant="secondary" size="sm" icon={<Square size={14} />} onClick={() => setSelectedIds([])}>
              {t('design.work_packages.clear', { defaultValue: 'Clear selection' })}
            </Button>
            <Badge size="sm">{selectedIds.length}/{items.length}</Badge>
          </div>
          {bootstrap.isError && <p role="alert" className="text-sm text-semantic-error">{getErrorMessage(bootstrap.error)}</p>}
          <ul className="max-h-72 overflow-auto rounded border border-border-light">
            {items.length === 0 && (
              <li className="px-3 py-2 text-sm text-content-secondary">
                {t('design.work_packages.none', { defaultValue: 'No work package yet.' })}
              </li>
            )}
            {items.map((wp) => (
              <li key={wp.id} className={picked === wp.id ? 'bg-surface-secondary' : ''}>
                <div className="flex items-start gap-2 px-3 py-2">
                  <input type="checkbox" checked={selectedIds.includes(wp.id)} onChange={() => toggleSelected(wp.id)} />
                  <button type="button" className="min-w-0 flex-1 text-left text-sm" onClick={() => setPicked(wp.id)} data-testid={`wp-item-${wp.code}`}>
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium">{wp.name}</span>
                      <Badge size="sm">{wp.code}</Badge>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-2 text-xs text-content-tertiary">
                      <span>{t('design.work_packages.factor', { defaultValue: 'Method factor' })}: {methodFactor(wp)}</span>
                      <span>Mode: {String((wp.method as { mode?: string }).mode ?? '3')}</span>
                      <span>{t('design.work_packages.rules', { defaultValue: 'Rules' })}: {wp.estimate_rules.length}</span>
                      <span>{t('design.work_packages.conditions', { defaultValue: 'Conditions' })}: {wp.condition_ids.length}</span>
                    </div>
                  </button>
                </div>
              </li>
            ))}
          </ul>

          <form
            className="grid gap-2 rounded border border-border-light p-3"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <h4 className="text-sm font-medium">{t('design.work_packages.new', { defaultValue: 'Create work package' })}</h4>
            <label className="text-xs text-content-secondary">
              {t('design.work_packages.name', { defaultValue: 'Name' })}
              <input className="oe-input mt-1 w-full" value={form.name} onChange={(e) => setForm((s) => ({ ...s, name: e.target.value }))} required />
            </label>
            <label className="text-xs text-content-secondary">
              IFC classes
              <input className="oe-input mt-1 w-full" value={form.ifcClasses} onChange={(e) => setForm((s) => ({ ...s, ifcClasses: e.target.value }))} />
            </label>
            <label className="text-xs text-content-secondary">
              type_key_prefix
              <input className="oe-input mt-1 w-full" value={form.typeKeyPrefixes} onChange={(e) => setForm((s) => ({ ...s, typeKeyPrefixes: e.target.value }))} />
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-xs text-content-secondary">
                Method label
                <input className="oe-input mt-1 w-full" value={form.methodLabel} onChange={(e) => setForm((s) => ({ ...s, methodLabel: e.target.value }))} />
              </label>
              <label className="text-xs text-content-secondary">
                Method factor
                <input className="oe-input mt-1 w-full" value={form.methodFactor} onChange={(e) => setForm((s) => ({ ...s, methodFactor: e.target.value }))} />
              </label>
              <label className="text-xs text-content-secondary sm:col-span-2">
                Method mode
                <select
                  className="oe-input mt-1 w-full"
                  value={form.methodMode}
                  onChange={(e) => setForm((s) => ({ ...s, methodMode: e.target.value === '1' ? '1' : '3' }))}
                >
                  <option value="3">3 - Hybrid (default)</option>
                  <option value="1">1 - Matrix theo công đoạn</option>
                </select>
              </label>
            </div>
            <label className="text-xs text-content-secondary">
              Estimate rules (csv)
              <input className="oe-input mt-1 w-full" value={form.estimateRules} onChange={(e) => setForm((s) => ({ ...s, estimateRules: e.target.value }))} />
            </label>
            <label className="text-xs text-content-secondary">
              Required skills (code:level)
              <input className="oe-input mt-1 w-full" value={form.requiredSkills} onChange={(e) => setForm((s) => ({ ...s, requiredSkills: e.target.value }))} />
            </label>
            <label className="text-xs text-content-secondary">
              Condition ids (csv)
              <input className="oe-input mt-1 w-full" value={form.conditionIds} onChange={(e) => setForm((s) => ({ ...s, conditionIds: e.target.value }))} />
            </label>
            <Button type="submit" variant="primary" icon={<Plus size={16} />} loading={create.isPending} disabled={!canManage || !form.name.trim()}>
              {t('design.work_packages.create', { defaultValue: 'Create' })}
            </Button>
            {create.isError && <p role="alert" className="text-sm text-semantic-error">{getErrorMessage(create.error)}</p>}
          </form>

          <section className="rounded border border-border-light p-3" data-testid="wp-template-editor">
            <h4 className="mb-2 text-sm font-medium">Template editor (bulk)</h4>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-xs text-content-secondary">Method id
                <input className="oe-input mt-1 w-full" value={methodDraft.id} onChange={(e) => setMethodDraft((s) => ({ ...s, id: e.target.value }))} />
              </label>
              <label className="text-xs text-content-secondary">Method label
                <input className="oe-input mt-1 w-full" value={methodDraft.label} onChange={(e) => setMethodDraft((s) => ({ ...s, label: e.target.value }))} />
              </label>
              <label className="text-xs text-content-secondary">Mode
                <select
                  className="oe-input mt-1 w-full"
                  value={methodDraft.mode}
                  onChange={(e) => setMethodDraft((s) => ({ ...s, mode: e.target.value === '1' ? '1' : '3' }))}
                >
                  <option value="3">3 - Hybrid (default)</option>
                  <option value="1">1 - Matrix theo công đoạn</option>
                </select>
              </label>
              <label className="text-xs text-content-secondary">Method factor
                <input className="oe-input mt-1 w-full" value={methodDraft.factor} onChange={(e) => setMethodDraft((s) => ({ ...s, factor: e.target.value }))} />
              </label>
              <label className="text-xs text-content-secondary">Condition ids (csv)
                <input className="oe-input mt-1 w-full" value={bulkConditionIds} onChange={(e) => setBulkConditionIds(e.target.value)} />
              </label>
              <label className="text-xs text-content-secondary sm:col-span-2">Required skills (code:level)
                <input className="oe-input mt-1 w-full" value={bulkSkills} onChange={(e) => setBulkSkills(e.target.value)} />
              </label>
              <label className="text-xs text-content-secondary sm:col-span-2">Components JSON (tổ hợp lựa chọn)
                <textarea className="oe-input mt-1 h-28 w-full" value={methodDraft.componentsJson} onChange={(e) => setMethodDraft((s) => ({ ...s, componentsJson: e.target.value }))} />
              </label>
              <label className="text-xs text-content-secondary sm:col-span-2">Chains JSON
                <textarea className="oe-input mt-1 h-28 w-full" value={methodDraft.chainsJson} onChange={(e) => setMethodDraft((s) => ({ ...s, chainsJson: e.target.value }))} />
              </label>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                icon={<Sparkles size={14} />}
                loading={aiSuggest.isPending}
                disabled={!canManage || !hasSelection || !aiInstruction.trim()}
                onClick={() => aiSuggest.mutate()}
              >
                AI suggest from selection
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={applyBulk.isPending}
                disabled={!canManage || !hasSelection || !methodDraft.id.trim() || !methodDraft.label.trim()}
                onClick={() => applyBulk.mutate()}
              >
                Apply to selected
              </Button>
            </div>
            <label className="mt-2 block text-xs text-content-secondary">
              AI instruction
              <textarea
                className="oe-input mt-1 h-20 w-full"
                value={aiInstruction}
                onChange={(e) => setAiInstruction(e.target.value)}
                placeholder="Ví dụ: Tối ưu template cho thi công ban đêm, mặt bằng hẹp, ưu tiên đội cốt thép."
              />
            </label>
            <p className="mt-1 text-xs text-content-tertiary">
              Context gửi cho AI gồm các work package đã chọn ({selectedIds.length}) và IFC selection hiện tại ({(selectedElementKeys ?? []).length}).
            </p>
            {(aiSuggest.isError || applyBulk.isError) && (
              <p role="alert" className="mt-2 text-sm text-semantic-error">
                {getErrorMessage(aiSuggest.error ?? applyBulk.error)}
              </p>
            )}
          </section>
        </div>

        <div className="flex min-w-0 flex-col gap-3">
          {!selected ? (
            <p className="rounded border border-border-light px-3 py-2 text-sm text-content-secondary">
              {t('design.work_packages.select', { defaultValue: 'Select a work package to view preview and resource assignments.' })}
            </p>
          ) : (
            <>
              <section className="rounded border border-border-light p-3" data-testid="wp-selector-editor">
                <h4 className="mb-2 text-sm font-medium">IFC grouping editor</h4>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="text-xs text-content-secondary sm:col-span-2">Name
                    <input className="oe-input mt-1 w-full" value={editMeta.name} onChange={(e) => setEditMeta((s) => ({ ...s, name: e.target.value }))} />
                  </label>
                  <label className="text-xs text-content-secondary">IFC classes (csv)
                    <input className="oe-input mt-1 w-full" value={selectorDraft.ifcClass} onChange={(e) => setSelectorDraft((s) => ({ ...s, ifcClass: e.target.value }))} />
                  </label>
                  <label className="text-xs text-content-secondary">type_key_prefix (csv)
                    <input className="oe-input mt-1 w-full" value={selectorDraft.typeKeyPrefix} onChange={(e) => setSelectorDraft((s) => ({ ...s, typeKeyPrefix: e.target.value }))} />
                  </label>
                  <label className="text-xs text-content-secondary">type_key_not_prefix (csv)
                    <input className="oe-input mt-1 w-full" value={selectorDraft.typeKeyNotPrefix} onChange={(e) => setSelectorDraft((s) => ({ ...s, typeKeyNotPrefix: e.target.value }))} />
                  </label>
                  <label className="text-xs text-content-secondary">material_contains (csv)
                    <input className="oe-input mt-1 w-full" value={selectorDraft.materialContains} onChange={(e) => setSelectorDraft((s) => ({ ...s, materialContains: e.target.value }))} />
                  </label>
                  <label className="text-xs text-content-secondary">storey
                    <input className="oe-input mt-1 w-full" value={selectorDraft.storey} onChange={(e) => setSelectorDraft((s) => ({ ...s, storey: e.target.value }))} />
                  </label>
                  <label className="text-xs text-content-secondary">phase (csv)
                    <input className="oe-input mt-1 w-full" value={selectorDraft.phase} onChange={(e) => setSelectorDraft((s) => ({ ...s, phase: e.target.value }))} />
                  </label>
                  <label className="text-xs text-content-secondary sm:col-span-2">key_matches (regex)
                    <input className="oe-input mt-1 w-full" value={selectorDraft.keyMatches} onChange={(e) => setSelectorDraft((s) => ({ ...s, keyMatches: e.target.value }))} />
                  </label>
                  <label className="text-xs text-content-secondary sm:col-span-2">key_in (stable id csv)
                    <textarea className="oe-input mt-1 h-20 w-full" value={selectorDraft.keyIn} onChange={(e) => setSelectorDraft((s) => ({ ...s, keyIn: e.target.value }))} />
                  </label>
                  <label className="text-xs text-content-secondary sm:col-span-2">Estimate rules (csv)
                    <input className="oe-input mt-1 w-full" value={editMeta.estimateRules} onChange={(e) => setEditMeta((s) => ({ ...s, estimateRules: e.target.value }))} />
                  </label>
                  <label className="text-xs text-content-secondary sm:col-span-2">Required skills (code:level)
                    <input className="oe-input mt-1 w-full" value={editMeta.requiredSkills} onChange={(e) => setEditMeta((s) => ({ ...s, requiredSkills: e.target.value }))} />
                  </label>
                  <label className="text-xs text-content-secondary sm:col-span-2">Condition ids (csv)
                    <input className="oe-input mt-1 w-full" value={editMeta.conditionIds} onChange={(e) => setEditMeta((s) => ({ ...s, conditionIds: e.target.value }))} />
                  </label>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!selectedElementKeys?.length}
                    onClick={() => setSelectorDraft((s) => ({ ...s, keyIn: (selectedElementKeys ?? []).join(', ') }))}
                  >
                    Load current IFC selection ({(selectedElementKeys ?? []).length})
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={saveSelected.isPending}
                    disabled={!canManage || !selected}
                    onClick={() => saveSelected.mutate()}
                  >
                    Save IFC grouping
                  </Button>
                </div>
                {saveSelected.isError && <p role="alert" className="mt-2 text-sm text-semantic-error">{getErrorMessage(saveSelected.error)}</p>}
              </section>

              <section className="rounded border border-border-light p-3" data-testid="wp-preview">
                <h4 className="mb-2 flex items-center gap-2 text-sm font-medium"><Boxes size={14} /> Preview</h4>
                {previewQ.isLoading ? <Skeleton className="h-20 w-full" /> : previewQ.isError ? (
                  <p role="alert" className="text-sm text-semantic-error">{getErrorMessage(previewQ.error)}</p>
                ) : previewQ.data ? (
                  <dl className="grid grid-cols-2 gap-2 text-sm">
                    <div><dt className="text-content-tertiary">Elements</dt><dd>{previewQ.data.selection.elements}</dd></div>
                    <div><dt className="text-content-tertiary">Positions covered</dt><dd>{previewQ.data.positions_covered}</dd></div>
                    <div><dt className="text-content-tertiary">Base total</dt><dd>{previewQ.data.base_total}</dd></div>
                    <div><dt className="text-content-tertiary">Adjusted total</dt><dd>{previewQ.data.adjusted_total}</dd></div>
                    <div><dt className="text-content-tertiary">Delta</dt><dd>{previewQ.data.delta_total}</dd></div>
                    <div><dt className="text-content-tertiary">Method factor</dt><dd>{previewQ.data.method_factor}</dd></div>
                  </dl>
                ) : null}
              </section>

              <section className="rounded border border-border-light p-3" data-testid="wp-resources">
                <h4 className="mb-2 flex items-center gap-2 text-sm font-medium"><Users size={14} /> Resource assignment</h4>
                <div className="mb-2 flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setRows((r) => [...r, emptyAssign()])} disabled={!canManage}>
                    {t('design.work_packages.add_assignment', { defaultValue: 'Add assignment' })}
                  </Button>
                  <Button variant="primary" size="sm" onClick={() => saveAssignments.mutate()} loading={saveAssignments.isPending} disabled={!canManage || !picked}>
                    {t('design.work_packages.save_assignments', { defaultValue: 'Save assignments' })}
                  </Button>
                </div>
                {rows.length === 0 && <p className="text-sm text-content-secondary">No assignment yet.</p>}
                <div className="flex max-h-80 flex-col gap-2 overflow-auto">
                  {rows.map((r, i) => (
                    <AssignRow
                      key={`${i}-${r.resource_id}-${r.role}`}
                      row={r}
                      index={i}
                      resources={resources}
                      skills={skills}
                      onChange={(next) => setRows((cur) => cur.map((x, idx) => (idx === i ? next : x)))}
                      onDelete={() => setRows((cur) => cur.filter((_, idx) => idx !== i))}
                    />
                  ))}
                </div>
                {saveAssignments.isError && <p role="alert" className="mt-2 text-sm text-semantic-error">{getErrorMessage(saveAssignments.error)}</p>}
                {assignmentQ.isError && <p role="alert" className="mt-2 text-sm text-semantic-error">{getErrorMessage(assignmentQ.error)}</p>}
                <div className="mt-3 border-t border-border-light pt-2 text-xs text-content-secondary">
                  <p>Skill catalog: {skills.length}</p>
                  {!!skills.length && <p>{skills.slice(0, 8).map((s) => s.code).join(', ')}{skills.length > 8 ? '…' : ''}</p>}
                </div>
              </section>

              <section className="rounded border border-border-light p-3" data-testid="wp-eligibility">
                <h4 className="mb-2 text-sm font-medium">Eligibility</h4>
                {eligibilityQ.isLoading ? <Skeleton className="h-16 w-full" /> : eligibilityQ.isError ? (
                  <p role="alert" className="text-sm text-semantic-error">{getErrorMessage(eligibilityQ.error)}</p>
                ) : eligibilityQ.data ? (
                  <div className="text-sm">
                    <p className="mb-2">Eligible {eligibilityQ.data.eligible_count} / {eligibilityQ.data.assignments.length}</p>
                    <ul className="space-y-1">
                      {eligibilityQ.data.assignments.map((a) => (
                        <li key={a.assignment_id} className="rounded border border-border-light px-2 py-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{a.resource_name}</span>
                            <Badge variant={a.eligible ? 'success' : 'warning'} size="sm">{a.eligible ? 'Eligible' : 'Missing skills'}</Badge>
                          </div>
                          {!a.eligible && <p className="mt-1 text-xs text-content-secondary">{a.missing_skills.map((m) => `${m.skill_code}(${m.min_level})`).join(', ')}</p>}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </section>
            </>
          )}

          <section className="rounded border border-border-light p-3" data-testid="wp-master-data">
            <h4 className="mb-2 text-sm font-medium">Execution master data</h4>
            {masterQ.isLoading ? <Skeleton className="h-24 w-full" /> : (
              <>
                <textarea className="oe-input h-48 w-full" value={masterJson} onChange={(e) => setMasterJson(e.target.value)} />
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setMasterJson(JSON.stringify(masterQ.data?.document ?? {}, null, 2))}>Reset</Button>
                  <Button variant="primary" size="sm" loading={saveMaster.isPending} disabled={!canManage} onClick={() => saveMaster.mutate()}>
                    Save master data
                  </Button>
                </div>
                {(masterQ.isError || saveMaster.isError) && (
                  <p role="alert" className="mt-2 text-sm text-semantic-error">{getErrorMessage(masterQ.error ?? saveMaster.error)}</p>
                )}
              </>
            )}
          </section>
        </div>
      </div>
    </Card>
  );
}

function AssignRow({
  row,
  index,
  resources,
  skills,
  onChange,
  onDelete,
}: {
  row: DraftAssign;
  index: number;
  resources: Resource[];
  skills: Skill[];
  onChange: (next: DraftAssign) => void;
  onDelete: () => void;
}) {
  const skillSet = new Set(skills.map((s) => s.code));
  const skillWarn = parseCsv(row.required_skills).some((token) => !skillSet.has(token.split(':')[0]!.trim()));
  return (
    <div className="rounded border border-border-light p-2 text-sm" data-testid={`wp-assignment-${index}`}>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs text-content-secondary">
          Unit
          <select className="oe-input mt-1 w-full" value={row.unit_kind} onChange={(e) => onChange({ ...row, unit_kind: e.target.value as DraftAssign['unit_kind'] })}>
            <option value="person">person</option>
            <option value="crew">crew</option>
            <option value="team">team</option>
          </select>
        </label>
        <label className="text-xs text-content-secondary">
          Resource
          <select
            className="oe-input mt-1 w-full"
            value={row.resource_id}
            onChange={(e) => {
              const nextId = e.target.value;
              const found = resources.find((r) => r.id === nextId);
              onChange({ ...row, resource_id: nextId, label: found?.name ?? row.label });
            }}
          >
            <option value="">(custom)</option>
            {resources.map((r) => <option key={r.id} value={r.id}>{r.name} · {r.resource_type}</option>)}
          </select>
        </label>
        <label className="text-xs text-content-secondary">
          Label
          <input className="oe-input mt-1 w-full" value={row.label} onChange={(e) => onChange({ ...row, label: e.target.value })} />
        </label>
        <label className="text-xs text-content-secondary">
          Role
          <input className="oe-input mt-1 w-full" value={row.role} onChange={(e) => onChange({ ...row, role: e.target.value })} />
        </label>
        <label className="text-xs text-content-secondary">
          Headcount
          <input className="oe-input mt-1 w-full" value={row.headcount} onChange={(e) => onChange({ ...row, headcount: e.target.value })} />
        </label>
        <label className="text-xs text-content-secondary">
          Allocation %
          <input className="oe-input mt-1 w-full" type="number" value={row.allocation_percent} onChange={(e) => onChange({ ...row, allocation_percent: Number(e.target.value) || 0 })} />
        </label>
        <label className="text-xs text-content-secondary">
          Required level
          <select className="oe-input mt-1 w-full" value={row.required_level} onChange={(e) => onChange({ ...row, required_level: e.target.value as DraftAssign['required_level'] })}>
            <option value="basic">basic</option>
            <option value="competent">competent</option>
            <option value="expert">expert</option>
          </select>
        </label>
        <label className="text-xs text-content-secondary sm:col-span-2">
          Required skills (code:level)
          <input className="oe-input mt-1 w-full" value={row.required_skills} onChange={(e) => onChange({ ...row, required_skills: e.target.value })} />
        </label>
      </div>
      <div className="mt-2 flex items-center justify-between">
        <span className={`text-xs ${skillWarn ? 'text-semantic-warning' : 'text-content-tertiary'}`}>
          {skillWarn ? 'Some skill codes are not in catalog.' : 'Skill codes validated against catalog.'}
        </span>
        <Button size="sm" variant="secondary" onClick={onDelete}>Remove</Button>
      </div>
    </div>
  );
}

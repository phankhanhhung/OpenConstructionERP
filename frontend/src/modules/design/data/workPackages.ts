import type { WorkPackage, WorkPackageDocument } from '../workPackagesApi';

export function parseCsv(value: string): string[] {
  return value
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

export function slug(value: string): string {
  const out = value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return out || 'work_package';
}

export function parseSkillsCsv(value: string): Array<{ skill_code: string; min_level: 'basic' | 'competent' | 'expert' }> {
  return parseCsv(value).map((token) => {
    const [code, level] = token.split(':').map((x) => x.trim());
    const minLevel = level === 'basic' || level === 'expert' ? level : 'competent';
    return { skill_code: code, min_level: minLevel };
  }).filter((s) => !!s.skill_code);
}

export function skillsToCsv(skills: Array<{ skill_code: string; min_level: 'basic' | 'competent' | 'expert' }>): string {
  return skills.map((s) => `${s.skill_code}:${s.min_level}`).join(', ');
}

export function buildCreateDocument(input: {
  name: string;
  ifcClasses: string;
  typeKeyPrefixes: string;
  estimateRules: string;
  methodLabel: string;
  methodFactor: string;
  methodMode: '1' | '3';
  requiredSkills: string;
  conditionIds: string;
}): WorkPackageDocument {
  const ifcClass = parseCsv(input.ifcClasses);
  const typeKeyPrefix = parseCsv(input.typeKeyPrefixes);
  const selector: Record<string, unknown> = {};
  if (ifcClass.length) selector.ifc_class = ifcClass;
  if (typeKeyPrefix.length) selector.type_key_prefix = typeKeyPrefix;
  const mode = input.methodMode || '3';
  const components =
    mode === '1'
      ? [
          {
            id: 'main_option',
            label: 'Main option',
            required: true,
            selected_option_id: 'default',
            options: [{ id: 'default', label: 'Default', factor: input.methodFactor.trim() || '1' }],
          },
        ]
      : [];
  return {
    code: slug(input.name),
    name: input.name.trim(),
    selector,
    method: {
      id: slug(input.methodLabel || input.name),
      label: input.methodLabel.trim() || input.name.trim(),
      factor: input.methodFactor.trim() || '1',
      mode,
      components,
      chains: [],
    },
    required_skills: parseSkillsCsv(input.requiredSkills),
    estimate_rules: parseCsv(input.estimateRules),
    condition_ids: parseCsv(input.conditionIds),
  };
}

export function methodFactor(wp: WorkPackage): string {
  const base = Number((wp.method as { factor?: string }).factor ?? '1');
  if (!Number.isFinite(base)) return '1.0000';
  return base.toFixed(4);
}

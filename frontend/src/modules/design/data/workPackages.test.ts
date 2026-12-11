import { describe, expect, it } from 'vitest';
import { buildCreateDocument, methodFactor, parseCsv, parseSkillsCsv, skillsToCsv, slug } from './workPackages';

describe('work package helpers', () => {
  it('parses csv tokens and slugifies names', () => {
    expect(parseCsv(' a, b ,, c ')).toEqual(['a', 'b', 'c']);
    expect(slug('Exterior Walls - Zone A')).toBe('exterior_walls_zone_a');
  });

  it('parses and serializes skill requirements', () => {
    expect(parseSkillsCsv('scaffold_cert:expert, electrician, welder:basic')).toEqual([
      { skill_code: 'scaffold_cert', min_level: 'expert' },
      { skill_code: 'electrician', min_level: 'competent' },
      { skill_code: 'welder', min_level: 'basic' },
    ]);
    expect(skillsToCsv([{ skill_code: 'scaffold_cert', min_level: 'expert' }])).toBe('scaffold_cert:expert');
  });

  it('builds a create document from ui inputs', () => {
    const doc = buildCreateDocument({
      name: 'Exterior Walls',
      ifcClasses: 'IfcWall',
      typeKeyPrefixes: 'wall/ext',
      estimateRules: 'wall_ext, finishes',
      methodLabel: 'Cast in place',
      methodFactor: '1.08',
      methodMode: '3',
      requiredSkills: 'scaffold_cert:competent',
      conditionIds: 'night_shift',
    });
    expect(doc.code).toBe('exterior_walls');
    expect(doc.selector).toEqual({ ifc_class: ['IfcWall'], type_key_prefix: ['wall/ext'] });
    expect(doc.method).toMatchObject({ mode: '3', components: [] });
    expect(doc.estimate_rules).toEqual(['wall_ext', 'finishes']);
  });

  it('reads numeric method factor safely from package', () => {
    expect(methodFactor({ method: { factor: '1.23456' } } as never)).toBe('1.2346');
  });
});

import { sync, type Ctx } from './ctx';
import { fail } from './errors';
import { ids, nameKey, sha256Hex } from './identity';
import { register } from './sync/fold';
import { insert, num, numOrNull, set, str, strOrNull } from './sql';
import type { Row, SqlTransport, Statement } from './transport';
import type {
  ChipTypeId,
  ChipTypeRef,
  ChoiceListId,
  ChoiceListView,
  FieldBinding,
  FieldDef,
  FieldDefId,
  FieldRole,
  FieldScope,
  FieldType,
  LayerView,
  MaterialId,
  NewFieldInput,
  PhaseKey,
  PhaseView,
  RecipeId,
  RecipeRef,
  RecipeValues,
  SetupChange,
  SetupVersionId,
  StepDefView,
  StepMode,
  StepRole,
} from './types';

// ---------- Templates (bundled JSON) ----------

export interface TemplateField {
  key: string;
  step?: StepRole;
  scope: FieldScope;
  label: string;
  type: FieldType;
  unit?: string;
  min?: number;
  max?: number;
  role?: FieldRole;
  binding?: FieldBinding;
  list?: string;
  multi?: boolean;
  toolType?: string;
  formula?: string;
}

export interface ChipTypeTemplate {
  key: string;
  name: string;
  description: string;
  fixtures: { label: string; slots: number }[];
  materials: string[];
  layers: { key: string; label: string | null; material: string | null }[];
  toolTypes: { key: string; name: string; usageUnit: 'uses' | 'passes' | 'minutes' }[];
  choiceLists: { key: string; name: string; purpose: ChoiceListView['purpose']; items: { key: string; label: string }[] }[];
  steps: { key: string; role: StepRole; name: string; mode: StepMode; description?: string; phases?: { key: string; label: string; oneAtATime?: boolean }[] }[];
  fields: TemplateField[];
  recipe: { changeNote: string; values: RecipeValues };
}

const ROLES: StepRole[] = ['check_in', 'mount', 'run', 'final', 'check_out'];

/** Checks a template's internal references. Templates are data, so this runs at the boundary. */
export function parseTemplate(raw: unknown): ChipTypeTemplate {
  const t = raw as ChipTypeTemplate;
  if (!t || typeof t.key !== 'string' || typeof t.name !== 'string') fail('invalid_input', 'template needs a key and a name');
  const roles = t.steps.map((s) => s.role);
  for (const r of ROLES) if (roles.filter((x) => x === r).length !== 1) fail('invalid_input', `template ${t.key}: needs exactly one ${r} step`);
  const lists = new Set(t.choiceLists.map((l) => l.key));
  const bindings = new Set<string>();
  for (const f of t.fields) {
    if (f.list && !lists.has(f.list)) fail('invalid_input', `template ${t.key}: field ${f.key} uses unknown list ${f.list}`);
    if (f.scope !== 'chip' && f.scope !== 'layer' && !f.step) fail('invalid_input', `template ${t.key}: field ${f.key} needs a step`);
    if (f.binding) {
      if (bindings.has(f.binding)) fail('invalid_input', `template ${t.key}: binding ${f.binding} used twice`);
      bindings.add(f.binding);
    }
  }
  if (new Set(t.fields.map((f) => f.key)).size !== t.fields.length) fail('invalid_input', `template ${t.key}: duplicate field keys`);
  return t;
}

// ---------- Setup definitions (one version, without ids) ----------

export interface FieldOptions {
  list?: string;
  multi?: boolean;
  toolType?: string;
  formula?: string;
}

export interface FieldSpec {
  stableKey: string;
  scope: FieldScope;
  stepRole: StepRole | null;
  label: string;
  type: FieldType;
  unit: string | null;
  min: number | null;
  max: number | null;
  options: FieldOptions;
  role: FieldRole | null;
  binding: FieldBinding | null;
  sort: number;
  hidden: boolean;
}

export interface PhaseSpec {
  stableKey: string;
  label: string;
  position: number;
  oneAtATime: boolean;
}

export interface StepSpec {
  stableKey: string;
  role: StepRole;
  name: string;
  mode: StepMode;
  description: string | null;
  position: number;
  phases: PhaseSpec[];
}

export interface LayerSpec {
  stableKey: string;
  position: number;
  label: string | null;
  materialId: string | null;
}

export interface SetupSpec {
  steps: StepSpec[];
  fields: FieldSpec[];
  layers: LayerSpec[];
}

/** Writes one setup version (steps, phases, fields, layers) and makes it current. */
export function planSetupVersion(ctx: Ctx, chipTypeId: string, version: number, spec: SetupSpec, notes: string | null, basedOn: string | null = null, templateVersionId?: string): { versionId: SetupVersionId; statements: Statement[] } {
  // A template v1 is identity: its id and its definitions' ids come from the definitions, so every device holds one v1.
  const versionId = (templateVersionId ?? ctx.id()) as SetupVersionId;
  const defId = (make: () => string) => (templateVersionId ? make() : ctx.id());
  const out: Statement[] = [insert('setup_versions', { id: versionId, chip_type_id: chipTypeId, version, notes, based_on_id: basedOn, ...sync(ctx) })];
  const stepIds = new Map<StepRole, string>();
  for (const s of spec.steps) {
    const id = defId(() => ids.stepDef(versionId, s.stableKey));
    stepIds.set(s.role, id);
    out.push(insert('step_defs', { id, setup_version_id: versionId, stable_key: s.stableKey, position: s.position, name: s.name, description: s.description, mode: s.mode, role: s.role, ...sync(ctx) }));
    for (const p of s.phases) {
      out.push(insert('phase_defs', { id: defId(() => ids.phaseDef(versionId, s.stableKey, p.stableKey)), step_def_id: id, stable_key: p.stableKey, position: p.position, label: p.label, one_at_a_time: p.oneAtATime ? 1 : 0, ...sync(ctx) }));
    }
  }
  for (const f of spec.fields) {
    out.push(
      insert('field_defs', {
        id: defId(() => ids.fieldDef(versionId, f.stableKey)),
        setup_version_id: versionId,
        stable_key: f.stableKey,
        scope: f.scope,
        step_def_id: f.stepRole ? (stepIds.get(f.stepRole) ?? fail('invalid_input', `no ${f.stepRole} step for ${f.label}`)) : null,
        label: f.label,
        type: f.type,
        unit: f.unit,
        spec_min: f.min,
        spec_max: f.max,
        options_json: Object.keys(f.options).length ? JSON.stringify(f.options) : null,
        role: f.role,
        binding: f.binding,
        sort: f.sort,
        hidden: f.hidden ? 1 : 0,
        ...sync(ctx),
      }),
    );
  }
  for (const l of spec.layers) {
    out.push(insert('layer_defs', { id: defId(() => ids.layerDef(versionId, l.stableKey)), setup_version_id: versionId, stable_key: l.stableKey, position: l.position, label: l.label, material_id: l.materialId, ...sync(ctx) }));
  }
  out.push(set(ctx, 'chip_types', chipTypeId, 'current_setup_version_id', versionId));
  return { versionId, statements: out };
}

export interface ExistingGlobals {
  materials: Map<string, string>; // lower-case name → id
  toolTypes: Set<string>; // stable keys
}

/** Statements that turn a template into a chip type with setup v1, lists, fixtures and recipe v1. */
export function planCreateChipType(ctx: Ctx, t: ChipTypeTemplate, existing: ExistingGlobals): { chipTypeId: ChipTypeId; statements: Statement[] } {
  const chipTypeId = ids.chipType(t.name) as ChipTypeId;
  const out: Statement[] = [insert('chip_types', { id: chipTypeId, name: t.name, template_key: t.key, current_setup_version_id: null, ...sync(ctx) }), set(ctx, 'chip_types', chipTypeId, 'name', t.name)];
  const materials = new Map(existing.materials);
  for (const name of t.materials) {
    if (materials.has(name.toLowerCase())) continue;
    const id = ids.material(name);
    materials.set(name.toLowerCase(), id);
    out.push(insert('materials', { id, name, ...sync(ctx) }), set(ctx, 'materials', id, 'name', name));
  }
  for (const tt of t.toolTypes) {
    if (existing.toolTypes.has(tt.key)) continue;
    const id = ids.toolType(tt.key);
    out.push(insert('tool_types', { id, stable_key: tt.key, name: tt.name, usage_unit: tt.usageUnit, ...sync(ctx) }), set(ctx, 'tool_types', id, 'name', tt.name), set(ctx, 'tool_types', id, 'usage_unit', tt.usageUnit));
  }
  for (const l of t.choiceLists) {
    const listId = ids.choiceList(chipTypeId, l.key);
    out.push(insert('choice_lists', { id: listId, chip_type_id: chipTypeId, stable_key: l.key, name: l.name, purpose: l.purpose, ...sync(ctx) }), set(ctx, 'choice_lists', listId, 'name', l.name));
    l.items.forEach((it, i) => out.push(...planChoiceItem(ctx, ids.templateItem(listId, it.key), listId, it.key, it.label, i)));
  }
  for (const fx of t.fixtures) out.push(...planFixture(ctx, ids.fixture(chipTypeId, fx.label), chipTypeId, fx.label, fx.slots));

  const spec: SetupSpec = {
    steps: t.steps.map((s, i) => ({
      stableKey: s.key,
      role: s.role,
      name: s.name,
      mode: s.mode,
      description: s.description ?? null,
      position: i + 1,
      phases: (s.phases ?? []).map((p, j) => ({ stableKey: p.key, label: p.label, position: j + 1, oneAtATime: !!p.oneAtATime })),
    })),
    fields: t.fields.map((f, i) => ({
      stableKey: f.key,
      scope: f.scope,
      stepRole: f.step ?? null,
      label: f.label,
      type: f.type,
      unit: f.unit ?? null,
      min: f.min ?? null,
      max: f.max ?? null,
      options: cleanOptions({ list: f.list, multi: f.multi, toolType: f.toolType, formula: f.formula }),
      role: f.role ?? null,
      binding: f.binding ?? null,
      sort: (i + 1) * 10,
      hidden: false,
    })),
    layers: t.layers.map((l, i) => ({ stableKey: l.key, position: i + 1, label: l.label, materialId: l.material ? (materials.get(l.material.toLowerCase()) ?? null) : null })),
  };
  const notes = 'From the ' + t.name + ' template';
  const materialName = new Map([...materials].map(([lower, id]) => [id, lower]));
  const hash = definitionsHash(normalizeSpec(spec, notes, (id) => materialName.get(id) ?? null));
  const v = planSetupVersion(ctx, chipTypeId, 1, spec, notes, null, ids.templateVersion(chipTypeId, t.key, hash));
  out.push(...v.statements);
  const runStep = t.steps.find((s) => s.role === 'run')!;
  const valuesJson = JSON.stringify(t.recipe.values);
  out.push(...planRecipe(ctx, ids.templateRecipe(chipTypeId, t.key, runStep.key, valuesJson, t.recipe.changeNote), chipTypeId, runStep.key, 1, valuesJson, t.recipe.changeNote, null));
  return { chipTypeId, statements: out };
}

export function planChoiceItem(ctx: Ctx, id: string, listId: string, key: string, label: string, sort: number): Statement[] {
  return [insert('choice_items', { id, list_id: listId, key, label, sort, hidden: 0, ...sync(ctx) }), set(ctx, 'choice_items', id, 'label', label), set(ctx, 'choice_items', id, 'sort', sort)];
}

export function planFixture(ctx: Ctx, id: string, chipTypeId: string, label: string, slots: number): Statement[] {
  return [insert('fixtures', { id, chip_type_id: chipTypeId, label, slots, ...sync(ctx) }), set(ctx, 'fixtures', id, 'label', label), set(ctx, 'fixtures', id, 'slots', slots)];
}

/** A recipe version, made current for its chip type (the current recipe is a register). */
export function planRecipe(ctx: Ctx, id: string, chipTypeId: string, stepKey: string, version: number, valuesJson: string, changeNote: string | null, basedOn: string | null): Statement[] {
  return [
    insert('recipes', { id, chip_type_id: chipTypeId, step_key: stepKey, version, values_json: valuesJson, change_note: changeNote, based_on_id: basedOn, ...sync(ctx) }),
    set(ctx, 'chip_types', chipTypeId, 'current_recipe', id),
  ];
}

/**
 * A setup version's definitions without ids, in one fixed shape. Its hash names a template v1, so the
 * same template gives the same v1 on every device, and migration 003 gives a legacy v1 the same id
 * when its definitions still equal the template's.
 */
export interface NormalizedDefs {
  notes: string | null;
  steps: { stable_key: string; position: number; name: string; description: string | null; mode: string; role: string }[];
  phases: { step: string; stable_key: string; position: number; label: string; one_at_a_time: number }[];
  fields: {
    stable_key: string; scope: string; step: string | null; label: string; type: string; unit: string | null; spec_min: number | null; spec_max: number | null;
    options_json: string | null; role: string | null; binding: string | null; sort: number; hidden: number;
  }[];
  layers: { stable_key: string; position: number; label: string | null; material: string | null }[];
}

export function definitionsHash(d: NormalizedDefs): string {
  const byKey = <T extends { stable_key: string }>(xs: T[], pre: (x: T) => string = () => '') => [...xs].sort((a, b) => (pre(a) + '\u001f' + a.stable_key < pre(b) + '\u001f' + b.stable_key ? -1 : 1));
  return sha256Hex(JSON.stringify({ notes: d.notes, steps: byKey(d.steps), phases: byKey(d.phases, (p) => p.step), fields: byKey(d.fields), layers: byKey(d.layers) }));
}

export function normalizeSpec(spec: SetupSpec, notes: string | null, materialName: (id: string) => string | null): NormalizedDefs {
  const stepKey = (role: StepRole | null) => (role ? (spec.steps.find((s) => s.role === role)?.stableKey ?? null) : null);
  return {
    notes,
    steps: spec.steps.map((s) => ({ stable_key: s.stableKey, position: s.position, name: s.name, description: s.description, mode: s.mode, role: s.role })),
    phases: spec.steps.flatMap((s) => s.phases.map((p) => ({ step: s.stableKey, stable_key: p.stableKey, position: p.position, label: p.label, one_at_a_time: p.oneAtATime ? 1 : 0 }))),
    fields: spec.fields.map((f) => ({
      stable_key: f.stableKey,
      scope: f.scope,
      step: stepKey(f.stepRole),
      label: f.label,
      type: f.type,
      unit: f.unit,
      spec_min: f.min,
      spec_max: f.max,
      options_json: Object.keys(f.options).length ? JSON.stringify(f.options) : null,
      role: f.role,
      binding: f.binding,
      sort: f.sort,
      hidden: f.hidden ? 1 : 0,
    })),
    layers: spec.layers.map((l) => {
      const m = l.materialId ? materialName(l.materialId) : null;
      return { stable_key: l.stableKey, position: l.position, label: l.label, material: m == null ? null : nameKey(m) };
    }),
  };
}

function cleanOptions(o: FieldOptions): FieldOptions {
  const out: FieldOptions = {};
  if (o.list) out.list = o.list;
  if (o.multi) out.multi = true;
  if (o.toolType) out.toolType = o.toolType;
  if (o.formula) out.formula = o.formula;
  return out;
}

// ---------- Loading a setup ----------

export interface Recipe extends RecipeRef {
  createdAt: string;
  changeNote: string | null;
  values: RecipeValues;
}

/** A loaded setup version with everything a view or command needs. */
export interface Setup {
  chipType: ChipTypeRef;
  versionId: SetupVersionId;
  version: number;
  steps: StepSpec[];
  fields: FieldDef[];
  specs: FieldSpec[];
  layers: LayerView[];
  lists: ChoiceListView[];
  recipe: Recipe | null;
}

type Query = SqlTransport['query'];

export async function loadChipTypeRef(q: Query, chipTypeId: ChipTypeId): Promise<{ ref: ChipTypeRef; currentVersionId: SetupVersionId }> {
  const rows = await q('SELECT id, name, current_setup_version_id FROM chip_types WHERE id = ? AND deleted = 0', [chipTypeId]);
  const r = rows[0] ?? fail('not_found', 'chip type not found');
  return { ref: { id: str(r, 'id') as ChipTypeId, name: str(r, 'name') }, currentVersionId: str(r, 'current_setup_version_id') as SetupVersionId };
}

export async function loadLists(q: Query, chipTypeId: ChipTypeId): Promise<ChoiceListView[]> {
  const lists = await q('SELECT id, stable_key, name, purpose FROM choice_lists WHERE chip_type_id = ? AND deleted = 0 ORDER BY created_at, stable_key', [chipTypeId]);
  const items = await q(
    'SELECT i.list_id, i.key, i.label, i.hidden FROM choice_items i JOIN choice_lists l ON l.id = i.list_id WHERE l.chip_type_id = ? AND i.deleted = 0 ORDER BY i.sort, i.created_at, i.id',
    [chipTypeId],
  );
  // A key logged before migration 003 resolves through its alias: a hidden entry that names the item it stands for.
  const aliases = await q(
    'SELECT a.list_id, a.key, i.key AS item_key, i.label FROM choice_aliases a JOIN choice_items i ON i.id = a.item_id JOIN choice_lists l ON l.id = a.list_id WHERE l.chip_type_id = ? ORDER BY a.id',
    [chipTypeId],
  );
  return lists.map((l) => {
    const own = items.filter((i) => i['list_id'] === l['id']).map((i) => ({ key: str(i, 'key'), label: str(i, 'label'), hidden: i['hidden'] === 1 }));
    const keys = new Set(own.map((i) => i.key));
    const old = aliases.filter((a) => a['list_id'] === l['id'] && !keys.has(str(a, 'key'))).map((a) => ({ key: str(a, 'key'), label: str(a, 'label'), hidden: true, aliasOf: str(a, 'item_key') }));
    return { id: str(l, 'id') as ChoiceListId, key: str(l, 'stable_key'), name: str(l, 'name'), purpose: strOrNull(l, 'purpose') as ChoiceListView['purpose'], items: [...own, ...old] };
  });
}

export function parseRecipe(r: Row): Recipe {
  const version = num(r, 'version');
  return {
    id: str(r, 'id') as RecipeId,
    version,
    label: 'v' + version,
    createdAt: str(r, 'created_at'),
    changeNote: strOrNull(r, 'change_note'),
    values: JSON.parse(str(r, 'values_json')) as RecipeValues,
  };
}

export async function loadRecipes(q: Query, chipTypeId: ChipTypeId): Promise<Recipe[]> {
  const rows = await q('SELECT * FROM recipes WHERE chip_type_id = ? AND deleted = 0 ORDER BY version DESC, hlc DESC', [chipTypeId]);
  return rows.map(parseRecipe);
}

/** The current recipe of a chip type is a register (design section 3): two saves from one base are a card, not a renumbering. */
export async function currentRecipeId(q: Query, chipTypeId: ChipTypeId): Promise<string | null> {
  const writes = await q("SELECT id, value, base_ids, hlc, device_id FROM sync_sets WHERE tbl = 'chip_types' AND row_id = ? AND col = 'current_recipe'", [chipTypeId]);
  const r = register(writes.map((w) => ({ id: str(w, 'id'), hlc: num(w, 'hlc'), device: str(w, 'device_id'), value: JSON.parse(str(w, 'value')) as unknown, base: JSON.parse(str(w, 'base_ids')) as string[] })));
  return (r?.value as string | null | undefined) ?? null;
}

export async function loadSetup(q: Query, chipTypeId: ChipTypeId, versionId?: SetupVersionId): Promise<Setup> {
  const { ref, currentVersionId } = await loadChipTypeRef(q, chipTypeId);
  const vid = versionId ?? currentVersionId;
  const vRows = await q('SELECT id, version FROM setup_versions WHERE id = ? AND chip_type_id = ?', [vid, chipTypeId]);
  const vRow = vRows[0] ?? fail('not_found', 'setup version not found');
  const stepRows = await q('SELECT * FROM step_defs WHERE setup_version_id = ? AND deleted = 0 ORDER BY position', [vid]);
  const phaseRows = await q(
    'SELECT p.* FROM phase_defs p JOIN step_defs s ON s.id = p.step_def_id WHERE s.setup_version_id = ? AND p.deleted = 0 ORDER BY p.position',
    [vid],
  );
  const fieldRows = await q(
    'SELECT f.*, s.role AS step_role, s.position AS step_pos FROM field_defs f LEFT JOIN step_defs s ON s.id = f.step_def_id WHERE f.setup_version_id = ? AND f.deleted = 0 ORDER BY COALESCE(s.position, 0), f.sort',
    [vid],
  );
  const layerRows = await q(
    'SELECT l.*, m.name AS material_name FROM layer_defs l LEFT JOIN materials m ON m.id = l.material_id WHERE l.setup_version_id = ? AND l.deleted = 0 ORDER BY l.position',
    [vid],
  );
  const lists = await loadLists(q, chipTypeId);
  const recipes = await loadRecipes(q, chipTypeId);
  const current = await currentRecipeId(q, chipTypeId);

  const steps: StepSpec[] = stepRows.map((s) => ({
    stableKey: str(s, 'stable_key'),
    role: str(s, 'role') as StepRole,
    name: str(s, 'name'),
    mode: str(s, 'mode') as StepMode,
    description: strOrNull(s, 'description'),
    position: num(s, 'position'),
    phases: phaseRows
      .filter((p) => p['step_def_id'] === s['id'])
      .map((p) => ({ stableKey: str(p, 'stable_key'), label: str(p, 'label'), position: num(p, 'position'), oneAtATime: p['one_at_a_time'] === 1 })),
  }));
  const specs: FieldSpec[] = fieldRows.map((f) => ({
    stableKey: str(f, 'stable_key'),
    scope: str(f, 'scope') as FieldScope,
    stepRole: strOrNull(f, 'step_role') as StepRole | null,
    label: str(f, 'label'),
    type: str(f, 'type') as FieldType,
    unit: strOrNull(f, 'unit'),
    min: numOrNull(f, 'spec_min'),
    max: numOrNull(f, 'spec_max'),
    options: f['options_json'] ? (JSON.parse(str(f, 'options_json')) as FieldOptions) : {},
    role: strOrNull(f, 'role') as FieldRole | null,
    binding: strOrNull(f, 'binding') as FieldBinding | null,
    sort: num(f, 'sort'),
    hidden: f['hidden'] === 1,
  }));
  const fields: FieldDef[] = fieldRows.map((f, i) => toFieldDef(str(f, 'id') as FieldDefId, vid, specs[i]!, lists));
  return {
    chipType: ref,
    versionId: vid,
    version: num(vRow, 'version'),
    steps,
    fields,
    specs,
    layers: layerRows.map((l) => ({
      stableKey: str(l, 'stable_key'),
      position: num(l, 'position'),
      label: strOrNull(l, 'label'),
      materialId: strOrNull(l, 'material_id') as MaterialId | null,
      materialName: strOrNull(l, 'material_name'),
    })),
    lists,
    recipe: recipes.find((r) => r.id === current) ?? recipes[0] ?? null,
  };
}

export function toFieldDef(id: FieldDefId, versionId: SetupVersionId, s: FieldSpec, lists: ChoiceListView[]): FieldDef {
  const list = s.options.list ? lists.find((l) => l.key === s.options.list) : undefined;
  return {
    id,
    setupVersionId: versionId,
    stableKey: s.stableKey,
    label: s.label,
    type: s.type,
    unit: s.unit,
    min: s.min,
    max: s.max,
    scope: s.scope,
    stepRole: s.stepRole,
    binding: s.binding,
    role: s.role,
    sort: s.sort,
    hidden: s.hidden,
    options: list?.items ?? [],
    multi: !!s.options.multi,
    choiceListId: list?.id ?? null,
    toolTypeKey: s.options.toolType ?? null,
    formula: s.options.formula ?? null,
  };
}

// ---------- Queries on a loaded setup ----------

export function stepOf(setup: Setup, role: StepRole): StepSpec {
  return setup.steps.find((s) => s.role === role) ?? fail('not_found', `${setup.chipType.name} has no ${role} step`);
}

export function fieldByBinding(setup: Setup, binding: FieldBinding): FieldDef | null {
  return setup.fields.find((f) => f.binding === binding) ?? null;
}

/** Visible, enterable fields of a scope (and step), in order. */
export function entryFields(setup: Setup, scope: FieldScope, stepRole?: StepRole): FieldDef[] {
  return setup.fields.filter((f) => f.scope === scope && !f.hidden && f.type !== 'calc' && (stepRole === undefined || f.stepRole === stepRole));
}

export function listFor(setup: Setup, purpose: NonNullable<ChoiceListView['purpose']>): ChoiceListView | null {
  return setup.lists.find((l) => l.purpose === purpose) ?? null;
}

export function reasonLabel(setup: Setup, purpose: NonNullable<ChoiceListView['purpose']>, key: string | null): string | null {
  if (key == null) return null;
  return listFor(setup, purpose)?.items.find((i) => i.key === key)?.label ?? key;
}

/** The reason of a chip event: Check-In rejects use the reject list, every other event the fail list. */
export function eventReason(setup: Setup, eventType: string | null, key: string | null): string | null {
  return reasonLabel(setup, eventType === 'reject' ? 'reject_reason' : 'fail_reason', key);
}

/** Phases of the run step, combined with a recipe's used flags and switch points. */
export function phaseViews(setup: Setup, recipe: Recipe | null): PhaseView[] {
  const step = setup.steps.find((s) => s.role === 'run');
  if (!step) return [];
  const phases = step.phases;
  const usedOf = (key: string) => (recipe ? (recipe.values.phases[key]?.used ?? false) : true);
  const lastUsed = [...phases].reverse().find((p) => usedOf(p.stableKey)) ?? phases[phases.length - 1];
  return phases.map((p) => {
    const rv = recipe?.values.phases[p.stableKey];
    return {
      key: p.stableKey as PhaseKey,
      label: p.label,
      position: p.position,
      oneAtATime: p.oneAtATime,
      used: usedOf(p.stableKey),
      switchAt: rv?.switchAt ?? null,
      switchNote: rv?.switchNote ?? null,
      isPolish: p === lastUsed,
    };
  });
}

export function stepViews(setup: Setup): StepDefView[] {
  const phases = phaseViews(setup, setup.recipe);
  return setup.steps.map((s) => ({
    stableKey: s.stableKey,
    role: s.role,
    name: s.name,
    mode: s.mode,
    description: s.description,
    position: s.position,
    phases: s.role === 'run' ? phases : [],
  }));
}

// ---------- Setup edits → a new version ----------

export function slugKey(label: string, taken: Set<string>): string {
  const base =
    label
      .normalize('NFKD')
      .replace(/[µμ]/g, 'u')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'field';
  let k = base;
  for (let i = 2; taken.has(k); i++) k = `${base}_${i}`;
  return k;
}

/**
 * Applies edits to the current spec. Returns the next spec plus statements for new choice lists
 * (inline options of a new choice field). Fields are never removed: hiding keeps their data.
 */
export function applySetupChanges(ctx: Ctx, setup: Setup, changes: SetupChange[]): { spec: SetupSpec; statements: Statement[] } {
  const steps = setup.steps.map((s) => ({ ...s, phases: s.phases.map((p) => ({ ...p })) }));
  const fields = setup.specs.map((f) => ({ ...f, options: { ...f.options } }));
  const layers: LayerSpec[] = setup.layers.map((l) => ({ stableKey: l.stableKey, position: l.position, label: l.label, materialId: l.materialId }));
  const out: Statement[] = [];
  const listKeys = new Set(setup.lists.map((l) => l.key));

  for (const c of changes) {
    switch (c.kind) {
      case 'add_field':
        fields.push(newFieldSpec(ctx, setup, c.field, fields, listKeys, out));
        break;
      case 'update_field': {
        const f = fields.find((x) => x.stableKey === c.stableKey) ?? fail('not_found', `no field ${c.stableKey}`);
        Object.assign(f, definedOnly(c.patch));
        if (f.label.trim() === '') fail('invalid_input', 'a field needs a name');
        break;
      }
      case 'set_phase_mode': {
        const p = steps.flatMap((s) => s.phases).find((x) => x.stableKey === c.phaseKey) ?? fail('not_found', `no phase ${c.phaseKey}`);
        p.oneAtATime = c.oneAtATime;
        break;
      }
      case 'rename_step': {
        const s = steps.find((x) => x.role === c.role) ?? fail('not_found', `no ${c.role} step`);
        if (!c.name.trim()) fail('invalid_input', 'a step needs a name');
        s.name = c.name.trim();
        break;
      }
      case 'add_layer': {
        const key = slugKey('layer_' + (layers.length + 1), new Set(layers.map((l) => l.stableKey)));
        layers.push({ stableKey: key, position: layers.length + 1, label: c.label ?? null, materialId: c.materialId ?? null });
        break;
      }
      case 'update_layer': {
        const l = layers.find((x) => x.stableKey === c.stableKey) ?? fail('not_found', `no layer ${c.stableKey}`);
        if (c.label !== undefined) l.label = c.label;
        if (c.materialId !== undefined) l.materialId = c.materialId;
        break;
      }
    }
  }
  const bindings = fields.filter((f) => f.binding).map((f) => f.binding);
  if (new Set(bindings).size !== bindings.length) fail('invalid_input', 'each binding can be used by one field only');
  return { spec: { steps, fields, layers }, statements: out };
}

function definedOnly<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function newFieldSpec(ctx: Ctx, setup: Setup, f: NewFieldInput, fields: FieldSpec[], listKeys: Set<string>, out: Statement[]): FieldSpec {
  if (!f.label.trim()) fail('invalid_input', 'a field needs a name');
  const needsStep = f.scope !== 'chip' && f.scope !== 'layer';
  if (needsStep && !f.stepRole) fail('invalid_input', `${f.label}: pick the step it is logged at`);
  if ((f.scope === 'pass_batch' || f.scope === 'pass_slot' || f.scope === 'polish') && f.stepRole !== 'run') fail('invalid_input', `${f.label}: pass fields belong to the fixture run step`);
  const stableKey = slugKey(f.label, new Set(fields.map((x) => x.stableKey)));
  const options: FieldOptions = {};
  if (f.type === 'choice') {
    if (f.choiceListId) {
      const list = setup.lists.find((l) => l.id === f.choiceListId) ?? fail('not_found', 'choice list not found');
      options.list = list.key;
    } else {
      const key = slugKey(stableKey + '_options', listKeys);
      listKeys.add(key);
      const listId = ids.choiceList(setup.chipType.id, key);
      out.push(insert('choice_lists', { id: listId, chip_type_id: setup.chipType.id, stable_key: key, name: f.label, purpose: null, ...sync(ctx) }), set(ctx, 'choice_lists', listId, 'name', f.label));
      const seen = new Set<string>();
      (f.options ?? []).forEach((label, i) => {
        // A typed item's id comes from its label, and its key is its id (design section 3, choice items).
        const id = ids.choiceItem(listId, label);
        if (seen.has(id)) return;
        seen.add(id);
        out.push(...planChoiceItem(ctx, id, listId, id, label.trim(), i));
      });
      options.list = key;
    }
    if (f.multi) options.multi = true;
  }
  if (f.type === 'tool') options.toolType = f.toolTypeKey ?? fail('invalid_input', `${f.label}: pick a tool type`);
  if (f.type === 'calc') options.formula = f.formula ?? fail('invalid_input', `${f.label}: needs a formula`);
  const maxSort = Math.max(0, ...fields.map((x) => x.sort));
  return {
    stableKey,
    scope: f.scope,
    stepRole: needsStep ? f.stepRole! : null,
    label: f.label.trim(),
    type: f.type,
    unit: f.unit ?? null,
    min: f.min ?? null,
    max: f.max ?? null,
    options,
    role: f.role ?? null,
    binding: f.binding ?? null,
    sort: maxSort + 10,
    hidden: false,
  };
}

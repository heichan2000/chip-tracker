/**
 * The DataAdapter contract every screen uses.
 *
 * One implementation (`createDataAdapter` in ./adapter.ts) runs over a `SqlTransport`:
 * the Tauri transport on the phone, sql.js in the browser and in tests.
 *
 * Conventions
 * - Unentered values are `null`. Render them as "—". Nothing here invents a default.
 * - Counts, averages, removals, rates and tool usage are computed from records on every read.
 * - Times are ISO-8601 UTC strings (`at`, `createdAt`). Format them in the UI.
 * - Slots are 1-based, as marked on the fixture.
 * - Every command runs in one transaction and returns what the UI needs to animate.
 * - Commands throw `DataError` (./errors.ts) with a `code` the UI can switch on.
 */
import type { SavedPhoto, XlsxSheet } from '../platform/native';
import type { ExcelSave } from './excelSave';

// ---------- IDs ----------

declare const brand: unique symbol;
export type Brand<T, B extends string> = T & { readonly [brand]: B };

export type ChipTypeId = Brand<string, 'ChipTypeId'>;
export type SetupVersionId = Brand<string, 'SetupVersionId'>;
/** A chip's record id (not its barcode). */
export type ChipId = Brand<string, 'ChipId'>;
export type FixtureId = Brand<string, 'FixtureId'>;
export type RunId = Brand<string, 'RunId'>;
export type PassId = Brand<string, 'PassId'>;
/** Any record that holds field values: chip, step visit, pass, slot reading. */
export type RecordId = Brand<string, 'RecordId'>;
export type FieldDefId = Brand<string, 'FieldDefId'>;
export type ToolId = Brand<string, 'ToolId'>;
export type OperatorId = Brand<string, 'OperatorId'>;
export type RecipeId = Brand<string, 'RecipeId'>;
export type PhotoId = Brand<string, 'PhotoId'>;
export type ChoiceListId = Brand<string, 'ChoiceListId'>;
export type MaterialId = Brand<string, 'MaterialId'>;
/** Stable key of a film phase (same across setup versions), e.g. "p9". */
export type PhaseKey = Brand<string, 'PhaseKey'>;

// ---------- Built-in workflow ----------

/** Chip status. The allowed transitions live in ./lifecycle.ts. */
export type ChipStatus =
  | 'expected' // on an expected list, not checked in
  | 'waiting_mount' // accepted (or set for rework), waiting for a fixture
  | 'on_fixture' // in a slot of a running fixture
  | 'final' // off the fixture (Stand By or unmounted), waiting for Final inspection
  | 'check_out' // passed Final inspection, not ticked yet
  | 'checked_out' // logged in the company MES and moved out
  | 'fail'
  | 'rejected'; // rejected at Check-In

/** Built-in route step roles. Names, order and fields of steps come from the setup. */
export type StepRole = 'check_in' | 'mount' | 'run' | 'final' | 'check_out';
export type StepMode = 'per_chip' | 'fixture' | 'fixture_run' | 'check';

/** What happened to a slot on a run. `running` = still on the fixture. */
export type SlotState = 'running' | 'stand_by' | 'rework' | 'fail' | 'unmounted' | 'empty';
export type RemoveOutcome = 'stand_by' | 'rework' | 'fail';

export type BadgeTone = 'wait' | 'run' | 'pass' | 'rework' | 'fail';
/** Glossary badge: EXPECTED · WAITING · IN PROGRESS · FINAL · CHECK-OUT · CHECKED OUT · REWORK ×n · FAIL · REJECTED */
export interface StatusBadge {
  label: string;
  tone: BadgeTone;
}

// ---------- Setup: fields, steps, phases ----------

export type FieldType = 'number' | 'choice' | 'text' | 'passfail' | 'photo' | 'tool' | 'calc';
/**
 * Where a field is logged.
 * chip: once per chip · layer: per layer · step: per chip at a per-chip step (Check-In, Final inspection)
 * pass_batch: once per pass, shared by every slot · pass_slot: per slot on each pass
 * polish: per chip during one-at-a-time polish
 */
export type FieldScope = 'chip' | 'layer' | 'step' | 'pass_batch' | 'pass_slot' | 'polish';
/**
 * How the workflow finds a user-defined field by meaning. Label and unit stay user-defined.
 * start_um: Check-In pre-measure (start height above the square)
 * remaining_um: per-slot reading on a pass ("µm left to square"); removal = previous − this
 * duration: pass time, filled by the timer (seconds)
 * film: the film tool used on a pass; pre-filled with the in-service film of the pass phase
 */
export type FieldBinding = 'start_um' | 'remaining_um' | 'duration' | 'film';
export type FieldRole = 'input' | 'outcome';

/** Stored value. number → number/calc; choice → option key; passfail → 'pass' | 'fail';
 * text → string; tool → ToolId; photo → PhotoId. */
export type FieldValue = number | string | null;

export interface ChoiceOption {
  key: string;
  label: string;
  hidden: boolean;
  /** An old key, logged before sync, that stands for the item with this key. Always hidden. */
  aliasOf?: string;
}

/** One field definition, as the field-type registry renders it. */
export interface FieldDef {
  id: FieldDefId;
  setupVersionId: SetupVersionId;
  stableKey: string;
  label: string;
  type: FieldType;
  unit: string | null;
  min: number | null;
  max: number | null;
  scope: FieldScope;
  /** Role of the step it belongs to (null for chip/layer scope). */
  stepRole: StepRole | null;
  binding: FieldBinding | null;
  role: FieldRole | null;
  sort: number;
  hidden: boolean;
  /** choice: resolved options (hidden ones kept so old values still show a label). */
  options: ChoiceOption[];
  multi: boolean;
  /** choice: the user's choice list this field reads from. */
  choiceListId: ChoiceListId | null;
  /** tool: tool type stable key (e.g. "film"). */
  toolTypeKey: string | null;
  /** calc: formula name; "removal" is computed by the workflow. */
  formula: string | null;
}

/** A field with its logged value (null = not entered) on one record. */
export interface FieldValueView {
  recordId: RecordId;
  field: FieldDef;
  value: FieldValue;
  /** Human text: number with one decimal + unit, choice label, OK/NG, tool label. "—" when null. */
  display: string;
  /** Recipe value when the logged value differed (planned vs actual). */
  planned: FieldValue;
  deviationReason: string | null;
}

export interface FieldInput {
  fieldDefId: FieldDefId;
  value: FieldValue;
  /** Why the value differs from the recipe preset (planned vs actual). */
  deviationReason?: string;
}

export interface PhaseView {
  key: PhaseKey;
  label: string;
  position: number;
  oneAtATime: boolean;
  /** From the recipe. Unused phases are shown dimmed. */
  used: boolean;
  /** Recipe switch point: a slot is near a switch at remaining ≤ switchAt. */
  switchAt: number | null;
  /** Recipe text for the switch, e.g. "30 ± 10 µm". */
  switchNote: string | null;
  /** True for the last used phase of the recipe (the polish phase). */
  isPolish: boolean;
}

export interface StepDefView {
  stableKey: string;
  role: StepRole;
  name: string;
  mode: StepMode;
  description: string | null;
  position: number;
  phases: PhaseView[];
}

export interface ChoiceListView {
  id: ChoiceListId;
  key: string;
  name: string;
  purpose: 'reject_reason' | 'fail_reason' | 'defect_type' | null;
  items: ChoiceOption[];
}

export interface LayerView {
  stableKey: string;
  position: number;
  label: string | null;
  materialId: MaterialId | null;
  materialName: string | null;
}

export interface FixtureView {
  id: FixtureId;
  label: string;
  slots: number;
  /** Computed: number of runs started on this fixture. */
  runs: number;
  busy: boolean;
  openRunId: RunId | null;
}

export interface ChipTypeRef {
  id: ChipTypeId;
  name: string;
}

export interface ChipTypeSummary extends ChipTypeRef {
  setupVersion: number;
  steps: number;
  fixtures: number;
  chips: number;
}

export interface RecipeRef {
  id: RecipeId;
  version: number;
  /** "v3" */
  label: string;
}

export interface SetupView {
  chipType: ChipTypeRef;
  versionId: SetupVersionId;
  version: number;
  steps: StepDefView[];
  /** Every field of this version, hidden ones included, sorted by step position then sort. */
  fields: FieldDef[];
  layers: LayerView[];
  choiceLists: ChoiceListView[];
  fixtures: FixtureView[];
  materials: { id: MaterialId; name: string }[];
  recipe: RecipeRef | null;
}

export interface NewFieldInput {
  label: string;
  type: FieldType;
  scope: FieldScope;
  /** Required for step / pass_batch / pass_slot / polish scopes. */
  stepRole?: StepRole;
  unit?: string | null;
  min?: number | null;
  max?: number | null;
  role?: FieldRole | null;
  binding?: FieldBinding | null;
  /** choice: inline options (a new choice list is created) or an existing list. */
  options?: string[];
  choiceListId?: ChoiceListId;
  multi?: boolean;
  toolTypeKey?: string;
  formula?: string;
}

/** Setup edits. One `saveSetup` call = one new setup version. */
export type SetupChange =
  | { kind: 'add_field'; field: NewFieldInput }
  | {
      kind: 'update_field';
      stableKey: string;
      patch: { label?: string; unit?: string | null; min?: number | null; max?: number | null; hidden?: boolean; sort?: number; role?: FieldRole | null };
    }
  | { kind: 'set_phase_mode'; phaseKey: PhaseKey; oneAtATime: boolean }
  | { kind: 'rename_step'; role: StepRole; name: string }
  | { kind: 'add_layer'; label?: string | null; materialId?: MaterialId | null }
  | { kind: 'update_layer'; stableKey: string; label?: string | null; materialId?: MaterialId | null };

// ---------- Templates ----------

export interface TemplateSummary {
  key: string;
  name: string;
  description: string;
}

// ---------- Home ----------

export interface HomeStep {
  role: StepRole;
  /** Step name from the setup (e.g. "Grind & Polish"). */
  label: string;
  /** Chips at this step: check_in = expected, mount = waiting (not rework), run = on fixtures,
   * final = waiting final inspection, check_out = passed, not ticked. */
  count: number;
}

export interface HomeView {
  /** Local date of the clock, YYYY-MM-DD. */
  today: string;
  fixturesRunning: number;
  steps: HomeStep[];
  /** Chips set for rework and waiting to mount ("Failed chips", off the route). */
  failedForRework: number;
  /** Running chips at or under the recipe switch point of their run's phase. */
  nearSwitch: number;
  chipTypes: number;
}

// ---------- Check-In ----------

export interface CheckInSessionRow {
  chipId: ChipId;
  chipCode: string;
  result: 'accepted' | 'rejected';
  /** Check-In pre-measure (start_um binding). */
  start: number | null;
  startUnit: string | null;
  startLabel: string | null;
  reasonLabel: string | null;
  at: string;
}

export interface ExpectedChipRef {
  chipId: ChipId;
  chipCode: string;
  listName: string | null;
}

export interface CheckInView {
  chipType: ChipTypeRef | null;
  /** Next chip on the expected list (in import order), or null. */
  current: ExpectedChipRef | null;
  /** Chips on the current expected list still to check in, in import order (current first). */
  upcoming: ExpectedChipRef[];
  /** Progress on the current expected list: "n of N expected". Null when no list. */
  progress: { done: number; total: number } | null;
  /** An expected list exists and every chip on it is checked in. */
  allDone: boolean;
  /** Check-In step fields of the current setup, not hidden, in order. */
  fields: FieldDef[];
  rejectReasons: ChoiceOption[];
  rejectReasonListId: ChoiceListId | null;
  /** Today's check-ins for this chip type, newest first. */
  session: CheckInSessionRow[];
}

export interface CheckInInput {
  chipTypeId: ChipTypeId;
  /** Scanned or typed. A code not on any list creates the chip. */
  chipCode: string;
  chipName?: string | null;
  result: 'accept' | 'reject';
  /** Required when rejecting: key from the reject-reason list. */
  rejectReasonKey?: string | null;
  values: FieldInput[];
}

export interface CheckInResult {
  chipId: ChipId;
  /** The Check-In visit record: attach Check-In photos to it (`addPhoto({ recordId, fieldDefId })`). */
  stepRecordId: RecordId;
  row: CheckInSessionRow;
  next: ExpectedChipRef | null;
  progress: { done: number; total: number } | null;
}

export interface ImportResult {
  listName: string;
  /** 0-based column used for chip IDs. */
  column: number;
  headerMatched: boolean;
  imported: number;
  skippedBlank: number;
  skippedDuplicate: number;
  codes: string[];
}

// ---------- Mount ----------

export interface WaitingChip {
  chipId: ChipId;
  chipCode: string;
  reworkCount: number;
  /** Last rework reason label, for rework chips. */
  reasonLabel: string | null;
  /** Height the chip would start the run at: last reading, else Check-In pre-measure. */
  start: number | null;
  unit: string | null;
  startLabel: string | null;
}

export interface MountView {
  chipType: ChipTypeRef;
  fixtures: FixtureView[];
  /** Rework chips first (most reworked first), then in check-in order. */
  waiting: WaitingChip[];
}

export interface StartRunInput {
  fixtureId: FixtureId;
  /** One entry per fixture slot (index 0 = slot 1); null = empty. */
  slots: (ChipId | null)[];
}

export interface StartRunResult {
  runId: RunId;
  chips: number;
}

// ---------- Grind & Polish / fixture run ----------

export interface MiniSlot {
  slot: number;
  state: SlotState;
}

export interface RunCard {
  runId: RunId;
  fixtureId: FixtureId;
  fixtureLabel: string;
  chipType: ChipTypeRef;
  phase: PhaseView | null;
  passes: number;
  recipe: RecipeRef | null;
  slots: MiniSlot[];
  counts: { running: number; standBy: number; rework: number; fail: number };
  nearSwitch: number;
}

export interface GrindPolishView {
  runs: RunCard[];
  chipsOnMachine: number;
  nearSwitch: number;
}

export interface SlotReading {
  passId: PassId;
  passNo: number;
  phaseKey: PhaseKey;
  value: number | null;
  /** previous reading − this reading; first pass uses the run start. */
  removal: number | null;
}

export interface RunSlotView {
  slot: number;
  chipId: ChipId | null;
  chipCode: string | null;
  state: SlotState;
  /** Height at mount: last reading of an earlier run, else the Check-In pre-measure. */
  start: number | null;
  /** Latest reading on this run. */
  last: number | null;
  /** Running and at or under the switch point of the run's phase. */
  near: boolean;
  offAfterPass: number | null;
  /** Average removal per pass on this run. */
  removedPerPass: number | null;
  readings: SlotReading[];
}

export interface PassSummary {
  passId: PassId;
  passNo: number;
  phaseKey: PhaseKey;
  phaseLabel: string;
  at: string;
  readings: number;
  avgRemoval: number | null;
  edited: boolean;
  /** One-chip polish pass (one-at-a-time phase). */
  oneAtATime: boolean;
  batch: FieldValueView[];
  /** Operator on the pass record (who logged it, or who last fixed a batch value); null before operators. */
  by: string | null;
}

export interface FixtureRunView {
  runId: RunId;
  fixtureId: FixtureId;
  fixtureLabel: string;
  chipType: ChipTypeRef;
  setupVersion: number;
  recipe: RecipeRef | null;
  startedAt: string;
  endedAt: string | null;
  passCount: number;
  nextPassNo: number;
  phases: PhaseView[];
  currentPhase: PhaseView | null;
  /** The reading field (remaining_um binding) for labels and units. */
  readingField: FieldDef | null;
  slots: RunSlotView[];
  running: number;
  /** Running slots near the switch of the current phase. */
  nearSlots: number[];
  /** Next used phase after the current one (the switch target). */
  switchTo: PhaseView | null;
  /** Newest first. */
  passes: PassSummary[];
  /** The polish phase and how it runs (one at a time or batch). */
  polish: PhaseView | null;
}

export interface PassEntrySlot {
  slot: number;
  chipId: ChipId;
  chipCode: string;
  last: number | null;
}

export interface ToolRef {
  toolId: ToolId;
  label: string;
  uses: number;
}

export interface PassEntryView {
  runId: RunId;
  fixtureLabel: string;
  chipType: ChipTypeRef;
  passNo: number;
  /** Default phase for the new pass (the run's current phase). */
  phaseKey: PhaseKey | null;
  phases: PhaseView[];
  batchFields: FieldDef[];
  /** Per-slot fields to enter (calc excluded). */
  slotFields: FieldDef[];
  readingField: FieldDef | null;
  durationField: FieldDef | null;
  filmField: FieldDef | null;
  /** In-service film per phase key (null when none). */
  filmByPhase: Record<string, ToolRef | null>;
  /** "Same as last pass": batch values of the previous pass mapped to current field ids. */
  lastPass: { passNo: number; phaseKey: PhaseKey; values: FieldInput[] } | null;
  /** Recipe presets by phase key, mapped to current field ids. */
  presets: Record<string, FieldInput[]>;
  slots: PassEntrySlot[];
}

export interface LogPassInput {
  runId: RunId;
  phaseKey: PhaseKey;
  batch: FieldInput[];
  /** Readings for running slots (1-based slot). */
  readings: { slot: number; values: FieldInput[] }[];
}

export interface LogPassResult {
  passId: PassId;
  passNo: number;
  readings: number;
  nearSlots: number[];
  film: ToolRef | null;
}

export interface EditLogEntry {
  at: string;
  recordId: RecordId;
  fieldLabel: string;
  unit: string | null;
  /** Slot of the reading, null for batch values. */
  slot: number | null;
  old: FieldValue;
  new: FieldValue;
  oldDisplay: string;
  newDisplay: string;
  /** Operator who saved the fix; null before operators existed. */
  by: string | null;
}

export interface PassReadingRow {
  slot: number;
  chipId: ChipId;
  chipCode: string;
  recordId: RecordId;
  readingFieldId: FieldDefId | null;
  value: number | null;
  /** Reading this one is compared with (previous pass on this slot, or run start). */
  previous: number | null;
  removal: number | null;
  /** Other per-slot / polish values on this reading. */
  values: FieldValueView[];
}

export interface PassView {
  passId: PassId;
  runId: RunId;
  fixtureLabel: string;
  chipType: ChipTypeRef;
  passNo: number;
  phaseKey: PhaseKey;
  phaseLabel: string;
  at: string;
  oneAtATime: boolean;
  edited: boolean;
  isLatest: boolean;
  batch: FieldValueView[];
  readings: PassReadingRow[];
  avgRemoval: number | null;
  /** Newest first. */
  edits: EditLogEntry[];
}

export interface CorrectionInput {
  recordId: RecordId;
  fieldDefId: FieldDefId;
  value: FieldValue;
}

export interface CorrectionResult {
  changed: number;
  edits: EditLogEntry[];
}

export interface RemoveChipInput {
  runId: RunId;
  slot: number;
  outcome: RemoveOutcome;
  /** Required for rework and fail: key from the fail-reason list. */
  reasonKey?: string | null;
  note?: string | null;
}

export interface RemoveChipResult {
  chipId: ChipId;
  chipCode: string;
  status: ChipStatus;
  reworkCount: number;
  /** The last running chip left: the run ended and the fixture is free. */
  runEnded: boolean;
}

export interface PolishQueueItem {
  slot: number;
  chipId: ChipId;
  chipCode: string;
  state: 'done' | 'now' | 'stand_by';
}

export interface PolishView {
  runId: RunId;
  fixtureLabel: string;
  chipType: ChipTypeRef;
  phase: PhaseView | null;
  queue: PolishQueueItem[];
  current: { slot: number; chipId: ChipId; chipCode: string; last: number | null } | null;
  /** 1-based position of the current chip in the queue. */
  position: number;
  finished: boolean;
  batchFields: FieldDef[];
  chipFields: FieldDef[];
  durationField: FieldDef | null;
  filmField: FieldDef | null;
  film: ToolRef | null;
}

export interface PolishOneInput {
  runId: RunId;
  slot: number;
  /** Pass-batch values for this chip's polish (time, rpm, film…). */
  batch: FieldInput[];
  /** Polish-scope values (checks) and any per-slot values (e.g. a final reading). */
  values: FieldInput[];
}

export interface PolishOneResult {
  passId: PassId;
  passNo: number;
  /** Every chip on the fixture is polished: all moved to Final inspection, run ended. */
  finished: boolean;
  runEnded: boolean;
  next: { slot: number; chipCode: string } | null;
}

export interface UnmountResult {
  moved: number;
  runEnded: boolean;
}

// ---------- Final inspection / Check-Out ----------

export interface CheckOutRow {
  chipId: ChipId;
  chipCode: string;
  chipType: ChipTypeRef;
  passedAt: string;
}

export interface FinalInspectionView {
  /** The chip being inspected: the one asked for if it is waiting, else the oldest waiting. */
  current: { chipId: ChipId; chipCode: string; chipType: ChipTypeRef; reworkCount: number } | null;
  waiting: number;
  /** Every chip waiting for Final inspection, oldest first (to match a scanned code). */
  queue: { chipId: ChipId; chipCode: string; chipType: ChipTypeRef }[];
  /** Final inspection fields of the current chip's type, not hidden. */
  fields: FieldDef[];
  failReasons: ChoiceOption[];
  failReasonListId: ChoiceListId | null;
  checkOutNowDefault: boolean;
  checkOut: CheckOutRow[];
}

export interface FinalInspectionInput {
  chipId: ChipId;
  result: 'pass' | 'rework' | 'fail';
  reasonKey?: string | null;
  /** "Check out now · already in the company MES". */
  checkOutNow?: boolean;
  values: FieldInput[];
}

export interface FinalInspectionResult {
  status: ChipStatus;
  reworkCount: number;
  next: { chipId: ChipId; chipCode: string } | null;
}

// ---------- Chips, detail, scan ----------

export type ChipGroup = 'all' | 'in_progress' | 'rework' | 'done' | 'fail_reject' | 'card';

export interface ChipsFilter {
  chipTypeId?: ChipTypeId | 'all';
  group?: ChipGroup;
  query?: string;
}

export interface ChipRow {
  chipId: ChipId;
  chipCode: string;
  chipName: string | null;
  chipType: ChipTypeRef;
  status: ChipStatus;
  reworkCount: number;
  badge: StatusBadge;
  /** "FX-LP-01 · slot 1 · 41.8 µm left", "Rework · waiting to mount", … */
  now: string;
  updatedAt: string;
  /** An open sync card is on this chip. */
  card: boolean;
}

export interface ChipsView {
  total: number;
  rows: ChipRow[];
}

export type NextAction =
  | { kind: 'check_in'; label: string; chipTypeId: ChipTypeId }
  | { kind: 'mount'; label: string; chipTypeId: ChipTypeId }
  | { kind: 'open_run'; label: string; runId: RunId; slot: number }
  | { kind: 'final'; label: string }
  | { kind: 'check_out'; label: string }
  | { kind: 'history'; label: string };

export type TimelineTone = 'normal' | 'rework' | 'fail';

export interface TimelinePass {
  passId: PassId;
  passNo: number;
  phaseLabel: string;
  at: string;
  value: number | null;
  removal: number | null;
  oneAtATime: boolean;
  edited: boolean;
  /** Operator who logged the pass; null for rows logged before operators existed. */
  by: string | null;
}

export interface TimelineItem {
  at: string;
  kind: 'expected' | 'checked_in' | 'rejected' | 'mounted' | 'stand_by' | 'rework' | 'fail' | 'unmounted' | 'final' | 'checked_out' | 'corrected';
  text: string;
  tone: TimelineTone;
  /** Operator who logged it; null for rows logged before operators existed (never guessed). */
  by: string | null;
  /** mounted: the run and this chip's passes on it. */
  runId?: RunId;
  passes?: TimelinePass[];
  /** G8, a chip event: its id, where it was logged, and how the merge counts it (only applied events count). */
  eventId?: string;
  device?: string;
  mergeState?: 'applied' | 'duplicate' | 'conflict' | 'waiting' | 'invalid';
  /** A duplicate: the operator of the event it repeats ("Same as Arjun's"). */
  duplicateOf?: string | null;
  /** A side of an open sync card: the card's key. */
  cardKey?: string | null;
}

export interface PhotoView {
  photoId: PhotoId;
  relPath: string;
  kind: string | null;
  labels: string[];
  takenAt: string;
  /** Pass number the photo was taken after, if it was taken on a run. */
  afterPass: number | null;
}

export interface ChipDetailView {
  chipId: ChipId;
  chipCode: string;
  chipName: string | null;
  chipType: ChipTypeRef;
  setupVersion: number;
  status: ChipStatus;
  badge: StatusBadge;
  now: string;
  reworkCount: number;
  recipe: RecipeRef | null;
  start: { value: number | null; unit: string | null; label: string } | null;
  latest: { value: number; unit: string | null } | null;
  /** failed: the step a failed or rejected chip stopped at. */
  route: { role: StepRole; label: string; state: 'done' | 'current' | 'todo' | 'failed' }[];
  nextAction: NextAction | null;
  /** Oldest first. */
  timeline: TimelineItem[];
  photos: PhotoView[];
  /** Values logged at per-chip steps (latest visit), by step. */
  steps: { role: StepRole; name: string; values: FieldValueView[] }[];
  /** The open sync card on this chip (two outcomes, or deleted then logged), else null. */
  card: string | null;
}

export type ScanResult =
  | { found: true; chipId: ChipId; chipCode: string; chipType: ChipTypeRef; badge: StatusBadge; now: string; nextAction: NextAction | null }
  | { found: false; code: string };

// ---------- Analyze, tools, recipes ----------

export interface PassRateRow {
  recipe: RecipeRef;
  /** Finished chips: checked out + check-out (passed) + fail. */
  n: number;
  passed: number;
  /** Rounded percent, null when n = 0. */
  rate: number | null;
}

export interface ParetoRow {
  reasonKey: string | null;
  label: string;
  count: number;
  /** Cumulative share, rounded percent. */
  cumulative: number;
}

export interface AnalyzeView {
  chipType: ChipTypeRef;
  chips: number;
  passRate: PassRateRow[];
  /** Rework + fail events with reasons. */
  failEvents: number;
  pareto: ParetoRow[];
}

export interface ToolView {
  toolId: ToolId;
  label: string;
  toolTypeKey: string;
  phaseKey: PhaseKey | null;
  /** Computed from logged records that reference this tool. */
  uses: number;
  inServiceAt: string | null;
  retiredAt: string | null;
}

export interface ToolsView {
  /** Films grouped by phase key, in phase order of the first chip type's setup. */
  filmGroups: { phaseKey: PhaseKey; label: string; tools: ToolView[] }[];
  tools: ToolView[];
  toolTypes: { key: string; name: string; usageUnit: string }[];
  fixtures: (FixtureView & { chipType: ChipTypeRef })[];
}

export interface RecipePhaseValues {
  used: boolean;
  switchAt?: number | null;
  switchNote?: string | null;
  note?: string | null;
  /** Presets for pass-batch fields by field stable key. */
  presets?: Record<string, FieldValue>;
}

export interface RecipeValues {
  phases: Record<string, RecipePhaseValues>;
}

export interface RecipeView extends RecipeRef {
  createdAt: string;
  changeNote: string | null;
  values: RecipeValues;
  current: boolean;
  /** Chips run on this recipe version (computed). */
  chips: number;
  /** Chips with at least one logged value that differed from a preset, and the reasons. */
  deviated: number;
  reasons: { reason: string; count: number }[];
}

// ---------- Operators ----------

/** A name, not a login: who saved a record on this device. */
export interface Operator {
  id: OperatorId;
  name: string;
  hidden: boolean;
  /** The last time this operator logged a chip event on this device, null if never. */
  lastAt: string | null;
}

export interface OperatorsView {
  /** The device's pick; null until someone picks (then every command fails with operator_required). */
  current: Operator | null;
  /** When this device last picked `current` (first pick, Switch, or "Yes, it's me"); null if never. Device-local, never synced. */
  confirmedAt: string | null;
  /** Shown operators: the most recent loggers first, then by name. */
  list: Operator[];
}

// ---------- Settings ----------

/** A sync conflict. `detail` holds both sides with device, operator and time; `choices` are what resolveCard takes. */
export interface SyncCard {
  key: string;
  kind: 'register' | 'fork' | 'value' | 'deleted';
  tbl: string;
  rowId: string;
  col: string | null;
  detail: Record<string, unknown>;
  choices: string[];
}

/** Who logged one side of a card, where and when (G1, G5). operator: null for rows logged before operators. */
export interface SyncWho {
  device: string;
  operator: string | null;
  at: string;
}

/** One way a card can go. `choice` is what resolveCard takes; `stands` marks the side that counts until someone picks. */
interface SyncSideBase {
  choice: string;
  stands: boolean;
}

/** A chip's story forked: two results logged on the same state (boards 16, 19). */
export interface SyncForkSide extends SyncSideBase {
  /** "Final inspection · Pass", "Removed after pass 4 · Rework". */
  label: string;
  /** For the buttons: "Keep Pass". */
  short: string;
  /** What it does to the chip: pass, rework or fail; other for any other step. */
  tone: 'pass' | 'rework' | 'fail' | 'other';
  /** The event type, for the screen's "If kept" line. */
  type: string;
  reason: string | null;
  /** The event and its duplicates on other devices. */
  events: SyncWho[];
  /** G6: what was logged after it on this side, oldest first. */
  then: string[];
  /** G6: the picks that chose this side. */
  picks: SyncWho[];
}

/** One reading fixed two ways (board 17). */
export interface SyncValueSide extends SyncSideBase {
  value: string;
  num: number | null;
  heads: SyncWho[];
  /** A pass reading: what the pass would remove from this chip, and its average, with this value. */
  removal: number | null;
  passAverage: number | null;
}

/** A value people set, set two ways (boards 18, 20). */
export interface SyncRegisterSide extends SyncSideBase {
  value: string;
  heads: SyncWho[];
  /** A setup version: "From the LPDN2 template" or "Made on Jin's phone", and the chips logged with it. */
  origin: string | null;
  chips: number | null;
}

export type SyncCardView =
  | {
      kind: 'fork';
      key: string;
      at: string;
      chipId: ChipId;
      chipCode: string;
      chipType: string;
      /** What both sides were logged after ("Stand By (pass 8, FX-ICE-02 slot 4)"); null when they are the chip's first events. */
      after: string | null;
      how: 'provisional' | 'picked' | 'picks disagree';
      sides: SyncForkSide[];
    }
  | { kind: 'value'; key: string; at: string; chipId: ChipId | null; chipCode: string | null; what: string; field: string; unit: string | null; old: string | null; sides: SyncValueSide[] }
  | {
      kind: 'register';
      key: string;
      at: string;
      /** "FX-LP-02", "LPDN2". */
      what: string;
      /** "slots", "current setup version", "name". */
      field: string;
      chipType: string | null;
      setup: boolean;
      /** A fixture: how many runs it has, so the screen can say whether a pick changes logged data. */
      runs: number | null;
      sides: SyncRegisterSide[];
      /** A setup version card: every version of the chip type, with where it was made. */
      history: { version: string; madeOn: string; at: string }[] | null;
    }
  | {
      kind: 'deleted';
      key: string;
      at: string;
      chipId: ChipId;
      chipCode: string;
      chipType: string;
      deleted: SyncWho & { sawUpTo: string | null };
      after: SyncWho & { label: string };
      sides: SyncSideBase[];
    };

/** A file Sync status names: waiting for Box, damaged, held for a newer schema, or failed to merge. */
export interface SyncFileView {
  path: string;
  error: string | null;
  /** The label of the device whose rows it holds, and those outbox rows ("DESK-3 rows 641 to 702"); null for an unknown name. */
  device: string | null;
  from: number | null;
  to: number | null;
}

/** What importing a phone file did (G9, board 23). */
export interface SyncImportResult {
  result: 'applied' | 'already imported' | 'held' | 'error';
  /** Why it could not be merged; null otherwise. */
  error: string | null;
  /** Whose rows the file holds, and which ("rows 413 to 498"); null when the file can't be read. */
  device: string | null;
  deviceId: string | null;
  from: number | null;
  to: number | null;
  rows: number | null;
  /** Rows that went in, rows that still wait for earlier rows, and the cards this import opened. */
  inserted: number;
  waiting: number;
  newCards: number;
  /** A copy is in the Box folder for the other laptops. */
  relayed: boolean;
  at: string;
}

/** A device this one has read (G4), or this one. */
export interface SyncDevice {
  id: string;
  label: string;
  me: boolean;
  /** self: this device. folder: its own files in the Box folder. file: a phone's files, imported on a laptop. */
  via: 'self' | 'folder' | 'file';
  /** via file: the label of the laptop that imported them. */
  importedOn: string | null;
  /** self: the last publish. Others: when the last of their files was merged here. */
  lastAt: string | null;
  /** self: rows published. Others: their rows merged here. */
  rows: number;
}

/** Sync status (design sections 4 and 11). Information only: nothing waits on a gap or a damaged file. */
export interface SyncStatus {
  /** 'none': no shared folder picked (the phone, a new laptop). 'missing': picked, but it can't be listed (Box signed out, folder gone). */
  folder: 'ok' | 'missing' | 'none';
  /** The Box folder picked on this device (a local setting), or null. */
  folderPath: string | null;
  deviceId: string;
  /** This device's label (G1): what every record and every other device shows for it. */
  deviceLabel: string;
  /** G3: the last publish to the folder, the last file merged from another device, the last saved phone export. */
  lastPublishAt: string | null;
  lastMergeAt: string | null;
  lastExportAt: string | null;
  /** G4: this device first, then every device it has read, by label. */
  devices: SyncDevice[];
  epoch: string;
  /** The last outbox row, and how far files and exports have taken them. */
  outbox: number;
  publishedTo: number;
  exportedTo: number;
  /** Rows that wait for their parents, e.g. "4 rows wait for rows from Jin's phone". */
  parked: number;
  cards: number;
  waiting: SyncFileView[];
  damaged: SyncFileView[];
  held: SyncFileView[];
  errors: SyncFileView[];
  /** Box conflict copies, partial files and anything else that is not a sync file. */
  ignored: number;
  /** "Waiting for Jin's phone rows 301 to 412". */
  gaps: { device: string; label: string; epoch: string; from: number; to: number }[];
  /** How far the newest stamps from other devices are ahead of this clock (a warning over 5 min). */
  filesAheadMs: number;
  log: string[];
}

export interface Settings {
  motion: boolean;
  vibrate: boolean;
  checkOutNowDefault: boolean;
  snapshotOnClose: boolean;
  cameraFallback: boolean;
}

// ---------- Photos ----------

export interface AddPhotoInput {
  chipId: ChipId;
  jpeg: Uint8Array;
  /** Record the photo belongs to (step visit, pass, slot reading). Defaults to the chip. */
  recordId?: RecordId;
  /** Photo field it fills, if any. */
  fieldDefId?: FieldDefId;
  kind?: string | null;
  labels?: string[];
}

export interface AddPhotoResult {
  photoId: PhotoId;
  saved: SavedPhoto;
}

// ---------- The adapter ----------

export interface DataAdapter {
  // Setup and templates
  /** Starter templates bundled as data (LPDN2, Iceman). */
  listTemplates(): TemplateSummary[];
  /** Turns a template into a chip type with setup v1, fixtures, choice lists and recipe v1. */
  createChipTypeFromTemplate(templateKey: string): Promise<ChipTypeId>;
  listChipTypes(): Promise<ChipTypeSummary[]>;
  /** Current setup (or a given version) with steps, phases, fields, lists, fixtures. */
  getSetup(chipTypeId: ChipTypeId, version?: number | SetupVersionId): Promise<SetupView>;
  /** Applies setup edits as one new version. Old records keep their version. */
  saveSetup(chipTypeId: ChipTypeId, changes: SetupChange[], notes?: string): Promise<{ version: number; versionId: SetupVersionId }>;
  addFixture(chipTypeId: ChipTypeId, label: string, slots: number): Promise<FixtureId>;
  /** Adds an item to a choice list (e.g. "+ add reason"); returns its key. */
  addChoiceItem(listId: ChoiceListId, label: string): Promise<string>;
  addMaterial(name: string): Promise<MaterialId>;

  // Home and the work loop
  home(): Promise<HomeView>;
  /** Defaults to the chip type of the next expected chip, else the first chip type. */
  checkInView(chipTypeId?: ChipTypeId): Promise<CheckInView>;
  /** Snapshots, then imports chip codes as an expected list. */
  importExpectedList(chipTypeId: ChipTypeId, cells: (string | number | null)[][], listName: string): Promise<ImportResult>;
  checkIn(input: CheckInInput): Promise<CheckInResult>;
  mountView(chipTypeId: ChipTypeId): Promise<MountView>;
  startRun(input: StartRunInput): Promise<StartRunResult>;
  grindPolishView(): Promise<GrindPolishView>;
  fixtureRunView(runId: RunId): Promise<FixtureRunView>;
  /** Sets the run's current film phase. */
  setRunPhase(runId: RunId, phaseKey: PhaseKey): Promise<void>;
  passEntryView(runId: RunId): Promise<PassEntryView>;
  /** Writes the pass, its batch values and one reading per slot in one transaction. */
  logPass(input: LogPassInput): Promise<LogPassResult>;
  passView(passId: PassId): Promise<PassView>;
  /** Fixes logged values; writes the edit log in the same transaction. */
  correctValues(edits: CorrectionInput[]): Promise<CorrectionResult>;
  removeChip(input: RemoveChipInput): Promise<RemoveChipResult>;
  polishView(runId: RunId): Promise<PolishView>;
  polishOne(input: PolishOneInput): Promise<PolishOneResult>;
  /** Moves every running chip to Final inspection and ends the run. */
  unmountRun(runId: RunId): Promise<UnmountResult>;
  /** `chipId`: the chip in hand (scanned). Ignored unless it is waiting for Final inspection. */
  finalInspectionView(chipId?: ChipId): Promise<FinalInspectionView>;
  finalInspection(input: FinalInspectionInput): Promise<FinalInspectionResult>;
  checkOut(chipId: ChipId): Promise<{ status: ChipStatus }>;

  // Chips
  chips(filter?: ChipsFilter): Promise<ChipsView>;
  chipDetail(chipId: ChipId): Promise<ChipDetailView>;
  scanLookup(code: string): Promise<ScanResult>;
  /** Soft delete (deleted = 1). Not allowed while the chip is on a fixture. */
  deleteChip(chipId: ChipId): Promise<void>;
  addPhoto(input: AddPhotoInput): Promise<AddPhotoResult>;

  // Analyze, tools, recipes
  analyze(chipTypeId: ChipTypeId): Promise<AnalyzeView>;
  toolsView(): Promise<ToolsView>;
  addTool(input: { toolTypeKey: string; label: string; phaseKey?: PhaseKey | null; barcode?: string | null }): Promise<ToolId>;
  setToolRetired(toolId: ToolId, retired: boolean): Promise<void>;
  recipes(chipTypeId: ChipTypeId): Promise<RecipeView[]>;
  createRecipeVersion(chipTypeId: ChipTypeId, values: RecipeValues, changeNote: string): Promise<RecipeRef>;

  // Operators
  operators(): Promise<OperatorsView>;
  /** Adds a name (or finds the same name, any case or spacing); returns its id. Does not pick it. */
  addOperator(name: string): Promise<OperatorId>;
  /** The device's pick, remembered until someone switches. Picking the same name again confirms it (confirmedAt). */
  setOperator(id: OperatorId): Promise<void>;
  /** Hidden operators leave the picker; their names stay on their records. */
  setOperatorHidden(id: OperatorId, hidden: boolean): Promise<void>;

  // Settings and Excel
  getSettings(): Promise<Settings>;
  updateSettings(patch: Partial<Settings>): Promise<Settings>;
  /** One sheet per chip type (chips × fields, reason, final result), one passes sheet per chip type, Events, Edits, raw values, field definitions. */
  buildExportSheets(): Promise<XlsxSheet[]>;
  /** The Excel file this laptop keeps: its end-of-day save, and how the last save went. */
  excelSave(): Promise<ExcelSave>;
  setExcelSave(patch: { auto?: boolean; at?: string }): Promise<ExcelSave>;
  /** Replaces that file with all current data. A failed write is the result's `error`, never a rejection. */
  saveExcel(): Promise<ExcelSave>;

  // Sync (docs/2026-11-24-sync-and-operators-design.md). Screens need designs first (rule 6).
  /** Open conflicts: two heads of a register or a correction, a fork in a chip's story, a chip logged on after a delete. */
  syncCards(): Promise<SyncCard[]>;
  /** The open cards as the Sync cards screen shows them (G5 to G7): chip codes, labels, operators and every side, newest first. */
  syncCardsView(): Promise<SyncCardView[]>;
  /** Resolves a card with one of its choices. The choice is a fact, so every device closes the card when it merges it. */
  resolveCard(key: string, choice: string): Promise<void>;
  syncStatus(): Promise<SyncStatus>;
  /** Publish this device's new rows to the shared folder and merge every file not read yet. */
  syncNow(): Promise<SyncStatus>;
  /** Phone: the rows since the last export (or everything). `save` hands the file to the share sheet; the export only counts when it returns true. */
  exportSyncFile(opts: { everything?: boolean; save: (fileName: string, bytes: Uint8Array) => Promise<boolean> }): Promise<{ saved: boolean; rows: number }>;
  /** Laptop: import a phone file, relay it to the shared folder and merge it. Importing again is safe. */
  importSyncFile(bytes: Uint8Array): Promise<SyncImportResult>;
  /** Browser dev and tests only: keeps the path, opens it and syncs. Null forgets it. The installed app has no shared folder and rejects a path. */
  setSyncFolder(path: string | null): Promise<SyncStatus>;
  /** Setup › Sync › This laptop: the label every device shows for this one (G1). */
  setDeviceLabel(label: string): Promise<void>;
}

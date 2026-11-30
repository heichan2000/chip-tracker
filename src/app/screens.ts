import type { ComponentType } from 'react';
import { LeaveConfirm } from './LeaveConfirm';
import type { NavAction } from './navState';
import { Analyze } from '../screens/Analyze';
import { CheckIn } from '../screens/CheckIn';
import { ChipDetail } from '../screens/ChipDetail';
import { Chips } from '../screens/Chips';
import { FinalInspection } from '../screens/FinalInspection';
import { FirstRun } from '../screens/FirstRun';
import { FixtureRun } from '../screens/FixtureRun';
import { GrindPolish } from '../screens/GrindPolish';
import { Home } from '../screens/Home';
import { Mount } from '../screens/Mount';
import { PassEntry } from '../screens/PassEntry';
import { PassView } from '../screens/PassView';
import { Photo } from '../screens/Photo';
import { PolishOne } from '../screens/PolishOne';
import { RemoveChip } from '../screens/RemoveChip';
import { Scan } from '../screens/Scan';
import { Settings } from '../screens/Settings';
import { Setup } from '../screens/Setup';
import { SyncCards } from '../screens/SyncCards';

export type TabId = 'home' | 'chips' | 'analyze' | 'setup';

/**
 * Every screen and the params it needs. `undefined` = no params; `X | undefined` = optional.
 * To add a screen: add it here, to SCREENS below, and create src/screens/<Name>.tsx.
 */
export interface ScreenParams {
  Home: undefined;
  /** `code`: a scanned chip ID that isn't in the app yet (Scan → "Check in this chip"). */
  CheckIn: { code?: string } | undefined;
  Mount: { chipId?: string } | undefined;
  GrindPolish: undefined;
  FixtureRun: { runId: string; slot?: number };
  PassEntry: { runId: string };
  PassView: { runId: string; passId: string };
  PolishOne: { runId: string };
  FinalInspection: { chipId?: string } | undefined;
  Chips: undefined;
  ChipDetail: { chipId: string };
  Analyze: undefined;
  Scan: undefined;
  /** tag: where the photo was taken, e.g. "slot 3 · after pass 4". recordId/fieldDefId: the record and photo field it fills. */
  Photo: { chipId?: string; tag?: string; recordId?: string; fieldDefId?: string } | undefined;
  FirstRun: undefined;
  /** tab: the laptop's Setup tab (laptop board 14: Sync). */
  Setup: { tab?: string } | undefined;
  /** key: the card to show first. */
  SyncCards: { key?: string } | undefined;
  Settings: undefined;
}
export type ScreenId = keyof ScreenParams;

export interface SheetParams {
  RemoveChip: { runId: string; slot: number };
  /** Back on a screen with unsaved input: Keep editing / Discard. `then` is what Discard does. */
  LeaveConfirm: { message: string; then: NavAction };
}
export type SheetId = keyof SheetParams;

/** What a screen component receives. */
export interface ScreenProps<S extends ScreenId> {
  params: ScreenParams[S];
}
export interface SheetProps<S extends SheetId> {
  params: SheetParams[S];
}

export interface ScreenDef<S extends ScreenId> {
  /** Which tab stays lit while this screen shows (handoff §3 tab grouping). */
  tab: TabId;
  /** Full-screen task: hides the tab bar and the scan FAB. */
  fullScreen: boolean;
  /** Shows the scan FAB (bottom right). */
  fab: boolean;
  component: ComponentType<ScreenProps<S>>;
}

const def = <S extends ScreenId>(tab: TabId, component: ComponentType<ScreenProps<S>>, opts: { fullScreen?: boolean; fab?: boolean } = {}): ScreenDef<S> => ({
  tab,
  component,
  fullScreen: opts.fullScreen ?? false,
  fab: opts.fab ?? false,
});

export const SCREENS: { [S in ScreenId]: ScreenDef<S> } = {
  Home: def('home', Home, { fab: true }),
  CheckIn: def('home', CheckIn, { fab: true }),
  Mount: def('home', Mount),
  GrindPolish: def('home', GrindPolish, { fab: true }),
  FixtureRun: def('home', FixtureRun),
  PassEntry: def('home', PassEntry, { fullScreen: true }),
  PassView: def('home', PassView, { fullScreen: true }),
  PolishOne: def('home', PolishOne, { fullScreen: true }),
  FinalInspection: def('home', FinalInspection, { fab: true }),
  Scan: def('home', Scan, { fullScreen: true }),
  Photo: def('home', Photo, { fullScreen: true }),
  FirstRun: def('home', FirstRun),
  Chips: def('chips', Chips, { fab: true }),
  ChipDetail: def('chips', ChipDetail, { fab: true }),
  Analyze: def('analyze', Analyze, { fab: true }),
  Setup: def('setup', Setup),
  Settings: def('setup', Settings),
  SyncCards: def('home', SyncCards),
};

export const SHEETS: { [S in SheetId]: ComponentType<SheetProps<S>> } = {
  RemoveChip,
  LeaveConfirm,
};

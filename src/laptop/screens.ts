import type { ComponentType } from 'react';
import type { ScreenId, ScreenProps } from '../app/screens';
import { LaptopCheckIn } from './LaptopCheckIn';
import { LaptopChips } from './LaptopChips';
import { LaptopFinal } from './LaptopFinal';
import { LaptopHome } from './LaptopHome';
import { LaptopRun } from './LaptopRun';
import { LaptopSetup } from './LaptopSetup';
import { LaptopSyncCards } from './LaptopSyncCards';

type LaptopScreens = { [S in ScreenId]?: ComponentType<ScreenProps<S>> };

/** Laptop boards that replace a phone screen. A screen not listed shows its phone layout in the content area. */
export const LAPTOP_SCREENS: LaptopScreens = {
  CheckIn: LaptopCheckIn,
  Chips: LaptopChips,
  ChipDetail: LaptopChips,
  FinalInspection: LaptopFinal,
  FixtureRun: LaptopRun,
  Home: LaptopHome,
  PassEntry: LaptopRun,
  Setup: LaptopSetup,
  SyncCards: LaptopSyncCards,
};

/** Screens that open as a side panel over the screen below them (Esc or the scrim closes it). design: boards 07, 08. */
export const DRAWER_SCREENS: ReadonlySet<ScreenId> = new Set<ScreenId>(['PassView', 'Photo']);

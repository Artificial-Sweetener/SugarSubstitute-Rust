//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026  Artificial Sweetener and contributors
//
//    This program is free software: you can redistribute it and/or modify
//    it under the terms of the GNU Affero General Public License as published by
//    the Free Software Foundation, either version 3 of the License, or
//    (at your option) any later version.
//
//    This program is distributed in the hope that it will be useful,
//    but WITHOUT ANY WARRANTY; without even the implied warranty of
//    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
//    GNU Affero General Public License for more details.
//
//    You should have received a copy of the GNU Affero General Public License
//    along with this program.  If not, see <https://www.gnu.org/licenses/>.

import type { TestInfo } from '@playwright/test';

/** The facets of the page a measurement was taken in, read from the host at that moment. */
export type WitnessContext = Record<string, string | number | boolean>;

/**
 * One measured subject: the control a scenario addressed, the element the host put under it,
 * its size, and, for an action, the value asked for with every place it was read back from.
 */
export interface Witness {
  context: WitnessContext;
  subject: string;
  receiver: string;
  width: number;
  height: number;
  /** Content wider than its box, where the measurement can tell. */
  clipped?: boolean;
  requested?: unknown;
  observed?: unknown[];
}

/**
 * Collect the witnesses behind each named outcome.
 *
 * The compatibility report admits a required outcome only on witnesses that satisfy the
 * contract's reviewed rule in `host-contracts.toml`, so a scenario records what it measured and
 * never decides what the measurement proves.
 */
export class WitnessLog {
  private readonly outcomes: Record<string, Witness[]> = {};

  /** File a measurement under the outcome it supports. */
  add(outcome: string, witness: Witness): void {
    (this.outcomes[outcome] ??= []).push(witness);
  }

  /** Return the witnesses by outcome, in the order they were measured. */
  get witnesses(): Readonly<Record<string, readonly Witness[]>> {
    return this.outcomes;
  }
}

/** One step of a condition: the values read back from the host at that point of the scenario. */
export type ConditionStep = Record<string, unknown>;

/**
 * Record the conditions a scenario went through, step by step.
 *
 * A contract's `conditions` in `host-contracts.toml` name the steps its proof covers. The
 * compatibility report admits a pass only when this record shows them in order, so a scenario
 * that stops exercising a condition stops claiming it.
 */
export class ConditionLog {
  private readonly recorded: Record<string, ConditionStep[]> = {};

  /** Add what the host showed at one step of a condition. */
  step(condition: string, values: ConditionStep): void {
    (this.recorded[condition] ??= []).push(values);
  }

  /** Return the steps by condition, in the order the scenario reached them. */
  get conditions(): Readonly<Record<string, readonly ConditionStep[]>> {
    return this.recorded;
  }
}

/**
 * Report that the installed host does not carry an optional form, with the readings that show it.
 *
 * A contract's `absences` in `host-contracts.toml` name the readings that mean the form is
 * absent. The compatibility report admits the absence only on a record holding those values, so
 * a scenario states what it read from the host and never excuses itself.
 */
export async function observeAbsentForm(
  info: TestInfo,
  behavior: string,
  readings: Record<string, unknown>,
  details: Record<string, unknown>,
): Promise<void> {
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify({
      ...details,
      unavailableBehaviors: [behavior],
      absences: { [behavior]: readings },
    }),
  });
}

/** Keep exact host evidence for repair while comparing only the observable contract between runs. */
export async function observeInstalledBehavior(
  info: TestInfo,
  details: unknown,
  outcome: unknown,
): Promise<void> {
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(details),
  });
  await info.attach('measured-host-outcome', {
    contentType: 'application/json',
    body: JSON.stringify(outcome),
  });
}

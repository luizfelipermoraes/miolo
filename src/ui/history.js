// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

const LIMIT = 100;

/**
 * The configurations chosen in this visit, for undo and redo.
 * @param {object} initial
 */
export function createHistory(initial) {
  let past = [];
  let present = initial;
  let future = [];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  return {
    push(configuration) {
      if (same(configuration, present)) return;
      past = [...past, present].slice(-LIMIT);
      present = configuration;
      future = [];
    },
    /** @returns the configuration to show, or null when there is nothing to undo */
    undo() {
      if (!past.length) return null;
      future = [present, ...future];
      present = past.pop();
      return present;
    },
    redo() {
      if (!future.length) return null;
      past = [...past, present];
      [present, ...future] = future;
      return present;
    },
    get canUndo() {
      return past.length > 0;
    },
    get canRedo() {
      return future.length > 0;
    },
  };
}

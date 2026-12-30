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
/** Distinguish raw graph history hooks from Sugar history ports and the canvas change tracker. */
import ts from 'typescript';

/** Follow a typed graph or its raw record through narrowing, aliases and destructuring. */
export function nativeGraphHistoryReceiver(
  checker: ts.TypeChecker,
  receiver: ts.Node,
  seen = new Set<ts.Node>(),
): boolean {
  if (seen.has(receiver)) return false;
  seen.add(receiver);
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  const types = type.isUnionOrIntersection() ? type.types : [type];
  if (
    types.some(
      (entry) =>
        entry.getSymbol()?.name === 'ComfyGraph' ||
        entry
          .getProperty('beforeChange')
          ?.declarations?.some(
            (d) => ts.isInterfaceDeclaration(d.parent) && d.parent.name.text === 'ComfyGraph',
          ),
    )
  )
    return true;
  if (
    ts.isObjectBindingPattern(receiver) &&
    ts.isVariableDeclaration(receiver.parent) &&
    receiver.parent.initializer
  )
    return nativeGraphHistoryReceiver(checker, receiver.parent.initializer, seen);
  if (
    ts.isParenthesizedExpression(receiver) ||
    ts.isAsExpression(receiver) ||
    ts.isNonNullExpression(receiver)
  )
    return nativeGraphHistoryReceiver(checker, receiver.expression, seen);
  if (ts.isConditionalExpression(receiver))
    return (
      nativeGraphHistoryReceiver(checker, receiver.whenTrue, seen) ||
      nativeGraphHistoryReceiver(checker, receiver.whenFalse, seen)
    );
  if (
    !types.some(
      (entry) =>
        !entry.getProperty('beforeChange') &&
        !entry.getProperty('afterChange') &&
        (entry.getStringIndexType() || entry.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)),
    )
  )
    return false;
  const key = ts.isCallExpression(receiver) ? receiver.expression : receiver;
  const name = ts.isIdentifier(key)
    ? key.text
    : ts.isPropertyAccessExpression(key)
      ? key.name.text
      : '';
  if (/^(?:(?:comfy|native|read|get|root)?graph|graphRef)$/i.test(name)) return true;
  if (!ts.isIdentifier(receiver)) return false;
  const declaration = checker.getSymbolAtLocation(receiver)?.valueDeclaration;
  return (
    !!declaration &&
    ts.isVariableDeclaration(declaration) &&
    !!declaration.initializer &&
    nativeGraphHistoryReceiver(checker, declaration.initializer, seen)
  );
}

/** The notifications Comfy's canvas sends around one edit. */
const CANVAS_HISTORY = ['onBeforeChange', 'onAfterChange', 'emitBeforeChange', 'emitAfterChange'];
/** The methods of Comfy's workflow change tracker that record a step or walk the recorded ones. */
const TRACKER_HISTORY = ['undoRedo', 'undo', 'redo', 'captureCanvasState'];

/** Other records carry an undo and a redo as well, so those two count on a history owner only. */
function historyWalkOwner(receiver: ts.Node): boolean {
  return ts.isIdentifier(receiver) && /^(?:owner|prototype|\w*tracker)$/i.test(receiver.text);
}

/** Keep canvas callbacks, subgraph observers and transaction methods with their distinct owners. */
export function nativeHistoryMember(
  checker: ts.TypeChecker,
  receiver: ts.Node,
  name: string,
): string | null {
  if ((name === 'undo' || name === 'redo') && !historyWalkOwner(receiver)) return null;
  if (CANVAS_HISTORY.includes(name) || TRACKER_HISTORY.includes(name)) {
    const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
    const member = type.getProperty(name);
    if (
      name === 'onAfterChange' &&
      member?.declarations?.some(
        (d) =>
          ts.isInterfaceDeclaration(d.parent) && d.parent.name.text === 'ObservableNativeSubgraph',
      )
    )
      return 'host graph observation slot';
    const canvas = member?.declarations?.some(
      (d) =>
        ts.isInterfaceDeclaration(d.parent) &&
        ['ComfyCanvas', 'GraphHookCanvas'].includes(d.parent.name.text),
    );
    if (
      canvas ||
      (!member &&
        type.getStringIndexType() &&
        (name !== 'onAfterChange' || !nativeGraphHistoryReceiver(checker, receiver)))
    ) {
      return TRACKER_HISTORY.includes(name)
        ? 'host history callback'
        : 'host canvas history callback';
    }
  }
  if (name === 'beforeChange' || name === 'afterChange')
    return nativeGraphHistoryReceiver(checker, receiver) ? 'host graph history' : null;
  return null;
}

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
/** List source locations where SugarCubes consumes native frontend structures or selectors. */
import { literalStyleProperties, themeRoleProperties } from './presentation-properties.js';
import ts from 'typescript';
import { serializedLinkTupleUse } from './serialized-link-tuples.js';
import { editorGraphComparison } from './editor-graph-identity.js';
import { isLocalVueAppMember } from './local-vue-app.js';
import { isLocalBrowserCanvasMember } from './browser-canvas.js';
import { hostModuleBindings, staticHostModule } from './host-module-bindings.js';
import { nativeGraphTopologyChecks } from './graph-topology-check.js';
import { registeredFields } from './extension-registration.js';
import { nativeMemberKind, nativeWidgetStorageReads } from './native-members.js';
import { NativePrototypes } from './native-prototypes.js';
import { NativeLabels, componentLookup, retainedFunctionName } from './native-labels.js';
import { relative } from 'node:path';
import { readFileSync } from 'node:fs';

interface Touch {
  path: string;
  line: number;
  column: number;
  kind: string;
  assumption: string;
  intent: string;
  declaration_owner?: string;
  native_dependency?: string;
  plain_read?: string;
}

const options = ts.readConfigFile('tsconfig.json', (file) => readFileSync(file, 'utf8'));
const config = ts.parseJsonConfigFileContent(options.config, ts.sys, process.cwd());
const requested: string[] = JSON.parse(readFileSync(0, 'utf8'));
const authored = new Set(requested);
const remaining = new Set(authored);
const program = ts.createProgram([...new Set([...config.fileNames, ...requested])], {
  ...config.options,
  allowJs: true,
  noEmit: true,
});
const checker = program.getTypeChecker();
const prototypes = new NativePrototypes(checker);
// Native preview state and Vue internals are also read on dynamically typed host objects.
const hostPrivateMembers = new Set([
  'imgs',
  'animatedImages',
  '_vnode',
  '__vueParentComponent',
  '__vue_app__',
  '$pinia',
  '_s',
  '__name',
  'subTree',
  'ssContent',
  'ssFallback',
]);
const labels = new NativeLabels(program);
for (const source of program.getSourceFiles()) {
  if (!source.fileName.replaceAll('\\', '/').endsWith('frontend/comfyui/ui/types/graph.ts'))
    continue;
  for (const declaration of source.statements) {
    if (!ts.isInterfaceDeclaration(declaration)) continue;
    for (const member of declaration.members) {
      if (member.name && ts.isIdentifier(member.name) && member.name.text.startsWith('_'))
        hostPrivateMembers.add(member.name.text);
    }
  }
}
/** Resolve the declaration supplying a selector through imports and local const aliases. */
function selectorDeclaration(
  argument: ts.Expression,
  seen = new Set<ts.Symbol>(),
): ts.VariableDeclaration | ts.PropertyAssignment | undefined {
  if (ts.isPropertyAccessExpression(argument) || ts.isElementAccessExpression(argument)) {
    const key = ts.isPropertyAccessExpression(argument)
      ? argument.name.text
      : checker.getTypeAtLocation(argument.argumentExpression);
    const name = typeof key === 'string' ? key : key.isStringLiteral() ? key.value : undefined;
    const member = name && labels.member(checker, argument.expression, name);
    if (member && member.kind === 'native selector consumer') return member.declaration;
  }
  if (!ts.isIdentifier(argument) && !ts.isPropertyAccessExpression(argument)) return;
  let symbol = checker.getSymbolAtLocation(ts.isIdentifier(argument) ? argument : argument.name);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  if (!symbol || seen.has(symbol)) return;
  seen.add(symbol);
  const declaration = symbol.valueDeclaration;
  if (
    declaration &&
    ts.isBindingElement(declaration) &&
    ts.isObjectBindingPattern(declaration.parent)
  ) {
    const key = declaration.propertyName ?? declaration.name;
    if (ts.isIdentifier(key) || ts.isStringLiteral(key)) {
      const member = labels.member(checker, declaration.parent, key.text);
      if (member?.kind === 'native selector consumer') return member.declaration;
    }
  }
  if (
    !declaration ||
    !ts.isVariableDeclaration(declaration) ||
    !ts.isVariableDeclarationList(declaration.parent) ||
    !(declaration.parent.flags & ts.NodeFlags.Const) ||
    !declaration.initializer
  )
    return;
  const initializer = declaration.initializer;
  if (ts.isStringLiteralLike(initializer) || ts.isTemplateExpression(initializer))
    return declaration;
  return selectorDeclaration(initializer, seen);
}

const results: Touch[] = [];
const hostMember =
  /^(?:app(?:Ref|Record)?|comfyApp|litegraph|lgraphcanvas|lgraphnode|comfyAPI|graph|canvas|nodeType|nodeDef|nodeData|workflowStore|extensionManager|graphCanvas|promptQueue)$/i;
const hostTypes =
  /^(?:Comfy(?:App(?:lication)?|Graph|Group|Node(?:Definition|Constructor)?|Widget|Input|Output|Link|Canvas|HostApi)|LiteGraphHost|LGraph(?:Canvas|Node)?)$/;
const cssAtom =
  /(?:[#.](?:graph-canvas(?:-container)?|lg-[\w-]+|p-[\w-]+|comfy[\w-]*|graph-canvas-panel|actionbar-container|minimap-main-container|workflow-tabs-container|litecontextmenu|litegraph)|\[data-(?:testid|node-id|pc-name|p-)[^\]\n]*\]|--(?:comfy|p-|litegraph)[\w-]*)/g;
const hostLiteral =
  /^(?:\/scripts\/|\/api\/(?!sugarcubes)|\/(?:system_stats|prompt|queue|object_info|history|view|upload|api|userdata|settings|embeddings)(?:[/?]|$)|Comfy\.|LiteGraph\.)/;

for (const source of program.getSourceFiles()) {
  const path = relative(process.cwd(), source.fileName).replaceAll('\\', '/');
  if (!remaining.delete(path)) continue;
  const intent = (item: ts.Node): string => {
    for (let scope: ts.Node | undefined = item; scope; scope = scope.parent) {
      for (const doc of ts.getJSDocCommentsAndTags(scope)) {
        if (ts.isJSDoc(doc) && typeof doc.comment === 'string' && doc.comment.trim())
          return doc.comment.trim();
      }
    }
    const moduleDoc = item.getSourceFile().text.match(/\/\*\*([\s\S]*?)\*\//);
    return moduleDoc?.[1]?.replace(/^\s*\* ?/gm, '').trim() ?? '';
  };
  const record = (
    node: ts.Node,
    kind: string,
    assumption: string,
    originDetails?: Pick<Touch, 'declaration_owner' | 'native_dependency' | 'plain_read'>,
    position?: number,
  ): void => {
    const origin = node.getSourceFile();
    const file = relative(process.cwd(), origin.fileName).replaceAll('\\', '/');
    if (!authored.has(file)) return;
    const location = origin.getLineAndCharacterOfPosition(position ?? node.getStart(origin));
    results.push({
      path: file,
      line: location.line + 1,
      column: location.character + 1,
      kind,
      assumption,
      intent: intent(node),
      ...originDetails,
    });
  };
  const recordMember = (node: ts.Node, key: string, receiver?: ts.Node): string | undefined => {
    if (receiver && !key.startsWith('__sugarcubes_'))
      for (const owner of prototypes.owners(receiver))
        record(node, 'host prototype member', owner + '.' + key);
    if (hostPrivateMembers.has(key)) record(node, 'host private member', key);
    const kind = receiver && nativeMemberKind(checker, receiver, key);
    if (kind) record(node, kind, key);
    const label = receiver && labels.member(checker, receiver, key);
    if (label?.kind === 'native selector consumer') {
      const owner = relative(process.cwd(), label.declaration.getSourceFile().fileName).replaceAll(
        '\\',
        '/',
      );
      record(label.declaration, 'DOM selector declaration', label.value);
      record(node, label.kind, label.value, { declaration_owner: owner });
    } else if (label) record(node, label.kind, label.value);
    if (kind) return kind + ' ' + key;
    if (hostPrivateMembers.has(key)) return 'host private member ' + key;
    return undefined;
  };
  const recordPrivateKey = (key: ts.Expression, receiver?: ts.Node): string | undefined => {
    const type = checker.getTypeAtLocation(key);
    if (type.isStringLiteral()) return recordMember(key, type.value, receiver);
    const candidates = type.isUnion() ? type.types : [type];
    for (const candidate of candidates) {
      if (candidate.isStringLiteral()) recordMember(key, candidate.value, receiver);
    }
    if (receiver && candidates.some((candidate) => !candidate.isStringLiteral()))
      for (const owner of prototypes.owners(receiver))
        record(key, 'unresolved host prototype member', owner + '[' + key.getText() + ']');
    return undefined;
  };
  const topologyChecks = new Map<ts.Node, string>();
  const registrations = new Map<ts.Node, string>();
  const storageReads = new Set<ts.Node>();
  const editorGraphReads = new Set<ts.Node>();
  const visit = (node: ts.Node): void => {
    if (serializedLinkTupleUse(checker, node))
      record(node, 'host serialized link', 'positional tuple');
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of themeRoleProperties(checker, node))
        record(property, 'product theme role', '--sc-' + property.text);
    }
    if (ts.isBinaryExpression(node)) {
      for (const check of nativeGraphTopologyChecks(checker, node)) {
        record(check.access, 'host graph topology probe', check.field);
        topologyChecks.set(check.access, 'host graph topology probe ' + check.field);
      }
      for (const read of nativeWidgetStorageReads(checker, node)) storageReads.add(read);
    }
    if (editorGraphComparison(program, checker, node, editorGraphReads))
      record(node, 'host editor graph identity', 'displayed graph against root');
    for (const binding of hostModuleBindings(node)) record(node, 'host module export', binding);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.InKeyword)
      recordPrivateKey(node.left, node.right);
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const member = node.propertyName ?? node.name;
      if (ts.isComputedPropertyName(member)) recordPrivateKey(member.expression, node.parent);
      else if (ts.isIdentifier(member) || ts.isStringLiteralLike(member))
        recordMember(node, member.text, node.parent);
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const receiver = node.expression;
      const dependency = ts.isElementAccessExpression(node)
        ? recordPrivateKey(node.argumentExpression, receiver)
        : recordMember(node, node.name.text, receiver);
      const operation =
        dependency ??
        topologyChecks.get(node) ??
        (storageReads.has(node) ? 'host previous widget value last_value' : undefined) ??
        (editorGraphReads.has(node)
          ? 'host editor graph identity displayed graph against root'
          : undefined);
      const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
      const symbol = type.getSymbol()?.name ?? '';
      const key = ts.isPropertyAccessExpression(node)
        ? node.name.text
        : ts.isStringLiteralLike(node.argumentExpression)
          ? node.argumentExpression.text
          : '';
      const plain =
        !operation &&
        key &&
        hostTypes.test(symbol) &&
        (ts.isReturnStatement(node.parent) ||
          (ts.isVariableDeclaration(node.parent) &&
            node.parent.initializer === node &&
            ts.isIdentifier(node.parent.name))) &&
        type
          .getSymbol()
          ?.declarations?.some(
            (decl) =>
              relative(process.cwd(), decl.getSourceFile().fileName).replaceAll('\\', '/') ===
              'frontend/comfyui/ui/types/graph.ts',
          );
      const nativeDependency = operation ?? registrations.get(node);
      const origin = nativeDependency
        ? { native_dependency: nativeDependency }
        : plain
          ? { plain_read: symbol + '.' + key }
          : undefined;
      const receiverName = ts.isIdentifier(receiver)
        ? receiver.text
        : ts.isPropertyAccessExpression(receiver)
          ? receiver.name.text
          : '';
      const access = node.getText(source);
      const namedHostChain =
        /^(?:this\.(?:#?options\.)?)?(?:app(?:Ref|Record)?|comfyApp|[Ll]ite[Gg]raph|LGraphCanvas|comfyAPI)(?:\??\.[A-Za-z_$][\w$]*)+$/.test(
          access,
        );
      const target = receiver.getText(source);
      if (
        /^this\.#(?:workflow|api|app|canvas|graph)$/.test(target) &&
        path.includes('Comfy') &&
        ts.isPropertyAccessExpression(node)
      ) {
        record(node, 'host adapter member', target.slice(6) + '.' + node.name.text, origin);
      }
      if (key && hostTypes.test(symbol))
        record(node, 'typed host member', symbol + '.' + key, origin);
      const namedHostReceiver =
        hostMember.test(receiverName) &&
        !(receiverName === 'canvas' && isLocalBrowserCanvasMember(program, checker, receiver, key));
      if (
        hostTypes.test(symbol) ||
        ((namedHostReceiver || namedHostChain) && !isLocalVueAppMember(checker, node))
      ) {
        record(node, 'host member', node.getText(source), origin);
      }
    }
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      for (const name of labels.componentLiterals(node.text))
        record(node, 'native component', name);
      if (
        path.endsWith('/core/ComfyVueComponents.ts') &&
        ts.isPropertyAssignment(node.parent) &&
        node.parent.initializer === node
      )
        record(node, 'native component', node.text);
      if (hostLiteral.test(node.text)) {
        const declaration = staticHostModule(node);
        if (declaration?.typeOnly) {
          record(node, 'frontend type import', node.text);
        } else {
          const bindings = declaration?.bindings;
          const binding = bindings?.length === 1 ? bindings[0] : undefined;
          const origin = binding
            ? { native_dependency: 'host module export ' + binding }
            : undefined;
          record(node, 'module, endpoint or setting', node.text, origin);
          if (bindings?.length === 0) record(node, 'host module activation', node.text);
        }
      }
      if (/(?<![\w-])graph-canvas-container(?![\w-])/.test(node.text))
        record(node, 'host graph container landmark', 'graph-canvas-container');
      for (const match of node.text.matchAll(
        /(?<![\w-])(widget-layout-field-label|node-inner-wrapper|node-collapse-button|advanced-inputs-button|subgraph-enter-button)(?![\w-])|(?<![\w-])(node-body-)[\w-]*/g,
      )) {
        const landmark = match[1] ?? match[2];
        if (landmark) record(node, 'host node landmark', landmark);
      }
      if (node.text.includes('node-header-')) record(node, 'host node landmark', 'node-header-');
      if (
        node.text === 'node-title' ||
        /\[\s*data-testid\s*=\s*["']?node-title["']?\s*\]/.test(node.text)
      )
        record(node, 'host node landmark', 'node-title');
      if (node.text === 'vue-app' || node.text.includes('#vue-app'))
        record(node, 'host Vue mount landmark', 'vue-app');
      if (node.text.includes('[data-v-app]'))
        record(node, 'host Vue mount landmark', '[data-v-app]');
      for (const match of node.text.matchAll(/\[aria-label\s*=\s*["']([^"']+)["']\s*\]/g))
        if (match[1]) record(node, 'ARIA landmark', match[1]);
      for (const property of literalStyleProperties(node, source))
        record(node, property.kind, property.name, undefined, property.position);
      const literal = node.getText(source);
      let offset = 0;
      for (const [atom] of node.text.matchAll(cssAtom)) {
        const index = literal.indexOf(atom, offset);
        if (index >= 0) offset = index + atom.length;
        if (!/^\[data-testid\s*(?:[~|^$*]?=)\s*["']?(?:sugarcubes-|sc-)/.test(atom))
          record(
            node,
            'host selector or token',
            atom,
            undefined,
            node.getStart(source) + Math.max(index, 0),
          );
      }
    }
    if (ts.isCallExpression(node) && node.arguments[1]) {
      const declaration = checker.getResolvedSignature(node)?.declaration;
      if (
        declaration &&
        ts.isFunctionDeclaration(declaration) &&
        declaration.name?.text === 'captureComfyHistoryMethod' &&
        declaration
          .getSourceFile()
          .fileName.replaceAll('\\', '/')
          .endsWith('/graph/ComfyHistoryMethod.ts')
      )
        recordPrivateKey(node.arguments[1], node.arguments[0]);
      if (componentLookup(declaration)) {
        const argument = node.arguments[1];
        const values = ts.isArrayLiteralExpression(argument) ? argument.elements : [argument];
        for (const value of values) {
          if (ts.isStringLiteralLike(value)) record(value, 'native component', value.text);
          else {
            const origin = selectorDeclaration(value);
            if (origin?.initializer && ts.isStringLiteralLike(origin.initializer))
              record(origin.initializer, 'native component', origin.initializer.text);
          }
        }
      }
      if (
        declaration &&
        ts.isFunctionDeclaration(declaration) &&
        declaration.name?.text === 'requireLiveGraphMethod' &&
        declaration
          .getSourceFile()
          .fileName.replaceAll('\\', '/')
          .endsWith('/graph/ComfyGraphMethod.ts')
      ) {
        recordPrivateKey(node.arguments[1], node.arguments[0]);
      }
      if (declaration && program.isSourceFileDefaultLibrary(declaration.getSourceFile())) {
        const owner = ts.isModuleBlock(declaration.parent)
          ? declaration.parent.parent
          : declaration.parent;
        const name = 'name' in declaration ? declaration.name?.getText() : undefined;
        if (
          name &&
          ((ts.isModuleDeclaration(owner) &&
            owner.name.text === 'Reflect' &&
            [
              'get',
              'set',
              'has',
              'deleteProperty',
              'defineProperty',
              'getOwnPropertyDescriptor',
            ].includes(name)) ||
            (ts.isInterfaceDeclaration(owner) &&
              owner.name.text === 'ObjectConstructor' &&
              ['hasOwn', 'defineProperty', 'getOwnPropertyDescriptor'].includes(name)))
        )
          recordPrivateKey(node.arguments[1], node.arguments[0]);
      }
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const argument = node.arguments[0];
      if (
        argument &&
        ['querySelector', 'querySelectorAll', 'getElementById', 'closest', 'matches'].includes(
          method,
        )
      ) {
        const type = checker.getTypeAtLocation(argument);
        const ownedId =
          method === 'getElementById' &&
          type.isStringLiteral() &&
          /^(?:sugarcubes-|sc-)/.test(type.value);
        const declaration = type.isStringLiteral() ? selectorDeclaration(argument) : undefined;
        const selector =
          (ts.isIdentifier(argument) || declaration) && type.isStringLiteral()
            ? JSON.stringify(type.value)
            : argument.getText(source);
        if (!ownedId && !/^[`'"](?:[.#](?:sc-|sugarcubes-)|\[data-sc-)/.test(selector)) {
          const owner =
            declaration &&
            relative(process.cwd(), declaration.getSourceFile().fileName).replaceAll('\\', '/');
          const possibilities = type.isUnion() ? type.types : [type];
          for (const value of possibilities) {
            if (value.isStringLiteral())
              record(
                argument,
                'DOM probe',
                method === 'getElementById' ? 'ID=' + value.value : value.value,
                owner && authored.has(owner) ? { declaration_owner: owner } : undefined,
              );
          }
          if (declaration && owner && authored.has(owner) && type.isStringLiteral()) {
            record(declaration, 'DOM selector declaration', type.value);
            record(argument, 'DOM lookup', selector, { declaration_owner: owner });
          } else record(argument, 'DOM lookup', selector);
        }
      }
      if (
        argument &&
        ['fetchApi', 'addEventListener', 'removeEventListener', 'dispatchCustomEvent'].includes(
          method,
        ) &&
        /(?:api|promptServer)$/i.test(node.expression.expression.getText(source)) &&
        ts.isStringLiteralLike(argument)
      ) {
        record(node, 'host transport', method + ' ' + argument.text);
      }
      if (
        node.expression.expression.getText(source) === 'Reflect' &&
        node.arguments[1] &&
        ts.isStringLiteral(node.arguments[1])
      ) {
        record(node, 'dynamic member', node.arguments[1].text);
      }
    }
    if (
      source.fileName.endsWith('ComfyRuntimeModuleLoader.ts') &&
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      (ts.isRegularExpressionLiteral(node.initializer) || ts.isStringLiteral(node.initializer))
    ) {
      record(node, 'bundle discovery', node.initializer.getText(source));
    }
    const functionName = retainedFunctionName(checker, node);
    if (functionName) record(node, 'host runtime function', functionName);
    if (ts.isPropertyAssignment(node) && /^Widget[A-Z]/.test(node.name.getText(source)))
      record(node, 'native component', node.name.getText(source));
    if (ts.isStringLiteralLike(node) || ts.isRegularExpressionLiteral(node)) {
      for (const prefix of ['vendor-vue-core-', 'vendor-primevue-'])
        if (node.text.toLowerCase().includes(prefix))
          record(node, 'host vendor chunk prefix', prefix);
    }
    if (ts.isCallExpression(node)) {
      const id = registeredFields(checker, node, record);
      if (id) registrations.set(node.expression, 'register host extension ' + id);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}
if (remaining.size)
  throw new Error(
    'TypeScript did not inspect these production sources: ' + [...remaining].sort().join(', '),
  );
process.stdout.write(JSON.stringify(results));

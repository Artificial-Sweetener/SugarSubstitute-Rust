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
import {
  hostPrivateMembers,
  hostMember,
  hostTypes,
  cssAtom,
  nativeDomLandmarks,
  exactNativeLandmark,
  productDomLookup,
} from './frontend-host-signatures.js';
import {
  nativeStorageOperation,
  nativeWidgetStorageReads,
  canvasAttachment,
} from './native-storage-access.js';
import { literalStyleProperties, themeRoleProperties } from './presentation-properties.js';
import ts from 'typescript';
import { indirectNativeRequest } from './indirect-native-request.js';
import { nativeBundleConventions } from './native-bundle-conventions.js';
import { nativeCanvasInteraction } from './native-canvas-members.js';
import { savedDefinitionEnvelope } from './workflow-definitions.js';
import { serializedLinkTupleUse } from './serialized-link-tuples.js';
import {
  editorGraphComparison,
  usesCanvasGraphFallback,
  validatesCanvasGraph,
} from './editor-graph-identity.js';
import { photoshopAppPath } from './editor-app.js';
import { isLocalVueAppMember } from './local-vue-app.js';
import { nativeDomScope } from './native-dom-scope.js';
import { promptEditorRoot, promptWidgetSelectors } from './prompt-widget-dom.js';
import { isLocalBrowserCanvasMember } from './browser-canvas.js';
import { releasedEditorField } from './editor-schema-members.js';
import {
  recordTransport,
  hostModuleBindings,
  nativeLogOperation,
  recordHostReference,
  recordRequestAddress,
} from './host-module-bindings.js';
import {
  nativeGraphTopologyChecks,
  nativeGraphObservationSlots,
  nativeGraphMethodKind,
} from './graph-topology-check.js';
import { registeredFields } from './extension-registration.js';
import { indexedWorkspaceRegistry } from './native-app-receivers.js';
import { nativeMemberKind } from './native-members.js';
import { plainHostDataRead, loaderFileWidget } from './documented-host-data.js';
import { NativePrototypes } from './native-prototypes.js';
import {
  NativeLabels,
  componentLookup,
  projectedLayoutSymbols,
  retainedFunctionName,
} from './native-labels.js';
import { HostRequestRoutes } from './host-request-routes.js';
import { relative } from 'node:path';
import { readFileSync } from 'node:fs';

interface Touch {
  path: string;
  line: number;
  column: number;
  end_line?: number;
  end_column?: number;
  kind: string;
  assumption: string;
  intent: string;
  declaration_owner?: string;
  native_dependency?: string | undefined;
  plain_read?: string;
  public_call?: string;
  typed_member?: string;
  member_declaration?: string;
  editor_schema_field?: string | undefined;
  scoped_dependency?: string | undefined;
  scope_source?: string;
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
const authoredSources = program
  .getSourceFiles()
  .filter((file) => authored.has(relative(process.cwd(), file.fileName).replaceAll('\\', '/')));
const requestRoutes = new HostRequestRoutes(checker, authoredSources);
const widgetSelectors = promptWidgetSelectors(
  program,
  authoredSources.filter((file) =>
    relative(process.cwd(), file.fileName).replaceAll('\\', '/').startsWith(promptEditorRoot),
  ),
);
const prototypes = new NativePrototypes(checker);
const labels = new NativeLabels(program, authored);
const bundleConvention = nativeBundleConventions(program);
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

const results: Touch[] = [];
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
    originDetails?: Pick<
      Touch,
      | 'declaration_owner'
      | 'native_dependency'
      | 'plain_read'
      | 'public_call'
      | 'typed_member'
      | 'member_declaration'
      | 'editor_schema_field'
      | 'scoped_dependency'
      | 'scope_source'
    >,
    position?: number,
  ): void => {
    const origin = node.getSourceFile();
    const file = relative(process.cwd(), origin.fileName).replaceAll('\\', '/');
    if (!authored.has(file)) return;
    const location = origin.getLineAndCharacterOfPosition(position ?? node.getStart(origin));
    const end = position === undefined ? origin.getLineAndCharacterOfPosition(node.end) : undefined;
    results.push({
      path: file,
      line: location.line + 1,
      column: location.character + 1,
      ...(end && { end_line: end.line + 1, end_column: end.character + 1 }),
      kind,
      assumption,
      intent: intent(node),
      ...originDetails,
    });
  };
  const persistedOrWidgetMember = (key: string): string | undefined => {
    if (key === 'widgets_values') return 'host serialized widget values';
    if (key === 'sugarcubes_composition') return 'workflow composition property';
    if (path.startsWith('frontend/') && (key === 'sugarcubesPanelHost' || key === 'uxpHost'))
      return 'editor page bridge member';
    if (
      path.startsWith('frontend/comfyui/') &&
      (key === 'allowedValues' || key === 'getOptionLabel')
    )
      return 'host restricted choice option';
    return undefined;
  };
  const recordMember = (node: ts.Node, key: string, receiver?: ts.Node): string | undefined => {
    if (receiver && !key.startsWith('__sugarcubes_'))
      for (const owner of prototypes.owners(receiver))
        record(node, 'host prototype member', owner + '.' + key);
    if (hostPrivateMembers.has(key)) record(node, 'host private member', key);
    const kind =
      (key === 'subgraphs' && receiver && savedDefinitionEnvelope(checker, receiver)
        ? 'host serialized workflow collection'
        : undefined) ??
      persistedOrWidgetMember(key) ??
      (receiver &&
        (prototypes.registryMember(receiver, key) ??
          nativeLogOperation(checker, receiver, key) ??
          nativeCanvasInteraction(checker, receiver, key) ??
          nativeGraphMethodKind(checker, receiver, key) ??
          nativeStorageOperation(checker, receiver, key, node) ??
          nativeMemberKind(checker, receiver, key, node)));
    if (kind) record(node, kind, key);
    const label = receiver && labels.member(checker, receiver, key);
    if (label?.kind === 'native selector consumer') {
      const owner = relative(process.cwd(), label.declaration.getSourceFile().fileName).replaceAll(
        '\\',
        '/',
      );
      const native_dependency = exactNativeLandmark(label.value);
      record(label.declaration, 'DOM selector declaration', label.value, { native_dependency });
      record(node, label.kind, label.value, { declaration_owner: owner, native_dependency });
    } else if (label) record(node, label.kind, label.value);
    if (kind) return kind + ' ' + key;
    if (hostPrivateMembers.has(key)) return 'host private member ' + key;
    return undefined;
  };
  const recordPrivateKey = (key: ts.Expression, receiver?: ts.Node): string | undefined => {
    const type = checker.getTypeAtLocation(key);
    if (type.isStringLiteral()) return recordMember(key, type.value, receiver);
    const candidates = type.isUnion() ? type.types : [type];
    const access = key.parent;
    const invokesMember =
      ts.isElementAccessExpression(access) &&
      ts.isCallExpression(access.parent) &&
      access.parent.expression === access;
    if (receiver && !invokesMember && nativeGraphObservationSlots(checker, receiver, candidates)) {
      for (const slot of candidates) {
        if (slot.isStringLiteral()) record(key, 'host graph observation slot', slot.value);
      }
      return;
    }
    for (const candidate of candidates) {
      if (candidate.isStringLiteral()) recordMember(key, candidate.value, receiver);
    }
    if (receiver && candidates.some((candidate) => !candidate.isStringLiteral()))
      for (const owner of prototypes.owners(receiver))
        record(key, 'unresolved host prototype member', owner + '[' + key.getText() + ']');
    return undefined;
  };
  const nativeAccesses = new Map<ts.Node, string>();
  const registrations = new Map<ts.Node, string>();
  const storageReads = new Set<ts.Node>();
  const editorGraphReads = new Set<ts.Node>();
  const visit = (node: ts.Node): void => {
    if (
      path.startsWith('frontend/') &&
      (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node))
    )
      for (const match of node.text.matchAll(
        /(?:^|(?<=[?&]))sc-panel-(?:host|session|transport)(?==|$)/g,
      ))
        record(node, 'editor page navigation parameter', match[0]);
    if (serializedLinkTupleUse(checker, node))
      record(node, 'host serialized link', 'positional tuple');
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        const name = property.name;
        if (!name) continue;
        const key =
          ts.isIdentifier(name) || ts.isStringLiteralLike(name)
            ? name.text
            : ts.isComputedPropertyName(name)
              ? checker.getTypeAtLocation(name.expression)
              : undefined;
        const text = typeof key === 'string' ? key : key?.isStringLiteral() ? key.value : undefined;
        if (text === 'subgraphs' && savedDefinitionEnvelope(checker, node))
          record(name, 'host serialized workflow collection', text);
        const direct = text && persistedOrWidgetMember(text);
        if (direct && text) record(name, direct, text);
      }
      for (const property of themeRoleProperties(checker, node))
        record(property, 'product theme role', '--sc-' + property.text);
    }
    if (ts.isBinaryExpression(node)) {
      if (usesCanvasGraphFallback(checker, node))
        record(node, 'host active graph selection', 'canvas before fallback');
      for (const check of nativeGraphTopologyChecks(checker, node)) {
        record(check.access, 'host graph topology probe', check.field);
        nativeAccesses.set(check.access, 'host graph topology probe ' + check.field);
      }
      for (const read of nativeWidgetStorageReads(checker, node)) storageReads.add(read);
    }
    if (ts.isConditionalExpression(node) && validatesCanvasGraph(checker, node))
      record(node, 'host active graph selection', 'validated canvas graph');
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
      const attached = canvasAttachment(checker, node);
      if (attached) {
        const kind = attached.owner === 'node' ? 'host node canvas' : 'host application canvas';
        const dependency = kind + ' attached canvas';
        record(node, kind, 'attached canvas');
        nativeAccesses.set(node, dependency);
        nativeAccesses.set(attached.graph, dependency);
      }
      const receiver = node.expression;
      const dependency = ts.isElementAccessExpression(node)
        ? recordPrivateKey(node.argumentExpression, receiver)
        : recordMember(node, node.name.text, receiver);
      const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
      const symbol = type.getSymbol()?.name ?? '';
      const key = ts.isPropertyAccessExpression(node)
        ? node.name.text
        : ts.isStringLiteralLike(node.argumentExpression)
          ? node.argumentExpression.text
          : '';
      const loaderFiles =
        symbol === 'ComfyWidget' && key === 'value' && loaderFileWidget(checker, receiver);
      if (loaderFiles) record(node, 'host loader file selection', 'value');
      const operation =
        (storageReads.has(node) ? 'host previous widget value last_value' : undefined) ??
        dependency ??
        (loaderFiles ? 'host loader file selection value' : undefined) ??
        nativeAccesses.get(node) ??
        (editorGraphReads.has(node)
          ? 'host editor graph identity displayed graph against root'
          : undefined);
      const plain =
        !operation && key && hostTypes.test(symbol) && plainHostDataRead(checker, node, type);
      const nativeDependency = operation ?? registrations.get(node);
      const publicCall = recordTransport(checker, node, key, requestRoutes, record);
      const origin = nativeDependency
        ? { native_dependency: nativeDependency }
        : publicCall
          ? { public_call: publicCall }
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
      const typedMember = key && hostTypes.test(symbol) ? symbol + '.' + key : undefined;
      const memberOrigin = typedMember ? { ...origin, typed_member: typedMember } : origin;
      if (
        /^this\.#(?:workflow|api|app|canvas|graph)$/.test(target) &&
        path.includes('Comfy') &&
        ts.isPropertyAccessExpression(node)
      ) {
        record(node, 'host adapter member', target.slice(6) + '.' + node.name.text, memberOrigin);
      }
      if (typedMember) record(node, 'typed host member', typedMember, origin);
      const browserCanvas =
        receiverName === 'canvas' && isLocalBrowserCanvasMember(program, checker, receiver, key);
      if (browserCanvas) record(node, 'browser canvas operation', access);
      const namedHostReceiver = hostMember.test(receiverName) && !browserCanvas;
      if (
        hostTypes.test(symbol) ||
        ((namedHostReceiver || namedHostChain) && !isLocalVueAppMember(checker, node))
      ) {
        const editor = photoshopAppPath(checker, node);
        if (editor) record(node, 'editor application member', editor);
        else {
          const declarations = key ? type.getProperty(key)?.declarations : undefined;
          const declaration = declarations?.length === 1 ? declarations[0] : undefined;
          let location: string | undefined;
          let editorSchemaField: string | undefined;
          if (declaration) {
            const file = declaration.getSourceFile();
            const fileName = relative(process.cwd(), file.fileName).replaceAll('\\', '/');
            if (authored.has(fileName) || program.isSourceFileDefaultLibrary(file)) {
              if (!memberOrigin && authored.has(fileName))
                editorSchemaField = releasedEditorField(fileName, declaration, checker, receiver);
              const name = program.isSourceFileDefaultLibrary(file)
                ? fileName.split('/').at(-1)
                : fileName;
              const position = file.getLineAndCharacterOfPosition(declaration.getStart(file));
              location =
                String(name) +
                ':' +
                String(position.line + 1) +
                ':' +
                String(position.character + 1);
            }
          }
          record(
            node,
            'host member',
            access,
            location
              ? {
                  ...memberOrigin,
                  member_declaration: location,
                  editor_schema_field: editorSchemaField,
                }
              : memberOrigin,
          );
        }
      }
    }
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      if (node.text === 'queue_running' || node.text === 'queue_pending')
        record(node, 'host queue response collection', node.text);
      if (node.text === 'widgets_values' && ts.isStringLiteralLike(node))
        record(node, 'host serialized widget values', node.text);
      for (const name of labels.componentLiterals(node.text))
        record(node, 'native component', name);
      if (
        path.endsWith('/core/ComfyVueComponents.ts') &&
        ts.isPropertyAssignment(node.parent) &&
        node.parent.initializer === node
      )
        record(node, 'native component', node.text);
      recordHostReference(node, record);
      for (const [kind, landmark] of nativeDomLandmarks(node.text)) record(node, kind, landmark);
      if (node.text === 'vue-app' || node.text.includes('#vue-app'))
        record(node, 'host Vue mount landmark', 'vue-app');
      for (const match of node.text.matchAll(/\[aria-label\s*=\s*["']([^"']+)["']\s*\]/g))
        if (match[1]) record(node, 'ARIA landmark', match[1]);
      const expanded = new Map<number, string>();
      for (const property of literalStyleProperties(node, source, checker)) {
        record(node, property.kind, property.name, undefined, property.position);
        if (property.expandedPrefix && property.position !== undefined)
          expanded.set(property.position, property.expandedPrefix);
      }
      const literal = node.getText(source);
      let offset = 0;
      for (const [atom] of node.text.matchAll(cssAtom)) {
        const index = literal.indexOf(atom, offset);
        if (index >= 0) offset = index + atom.length;
        if (expanded.get(node.getStart(source) + index) === atom) continue;
        if (!/^\[data-testid\s*(?:[~|^$*]?=)\s*["']?(?:sugarcubes-|sc-)/.test(atom))
          record(
            node,
            'host selector or token',
            atom,
            { native_dependency: exactNativeLandmark(atom) },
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
            const origin = labels.selectorDeclaration(checker, value);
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
      if (
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'call' &&
        ts.isPropertyAccessExpression(node.expression.expression) &&
        node.expression.expression.name.text === 'hasOwnProperty' &&
        checker
          .getSymbolAtLocation(node.expression.expression.name)
          ?.declarations?.some((member) =>
            program.isSourceFileDefaultLibrary(member.getSourceFile()),
          )
      )
        recordPrivateKey(node.arguments[1], node.arguments[0]);
      if (declaration && program.isSourceFileDefaultLibrary(declaration.getSourceFile())) {
        const owner = ts.isModuleBlock(declaration.parent)
          ? declaration.parent.parent
          : declaration.parent;
        const name = 'name' in declaration ? declaration.name?.getText() : undefined;
        if (
          ts.isInterfaceDeclaration(owner) &&
          owner.name.text === 'ObjectConstructor' &&
          (name === 'assign' || name === 'defineProperties')
        ) {
          const target = node.arguments[0];
          for (const fields of node.arguments.slice(1)) {
            if (!ts.isObjectLiteralExpression(fields)) continue;
            for (const field of fields.properties) {
              if (ts.isSpreadAssignment(field)) continue;
              const key = field.name;
              if (ts.isComputedPropertyName(key)) recordPrivateKey(key.expression, target);
              else if (ts.isIdentifier(key) || ts.isStringLiteralLike(key))
                recordMember(key, key.text, target);
            }
          }
        }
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
        const possibilities = type.isUnion() ? type.types : [type];
        const declaration = type.isStringLiteral()
          ? labels.selectorDeclaration(checker, argument)
          : undefined;
        const selector =
          (ts.isIdentifier(argument) || declaration) && type.isStringLiteral()
            ? JSON.stringify(type.value)
            : argument.getText(source);
        const methodDeclaration = checker.getResolvedSignature(node)?.declaration;
        const browserSelector =
          method !== 'getElementById' &&
          methodDeclaration &&
          program.isSourceFileDefaultLibrary(methodDeclaration.getSourceFile());
        const root = browserSelector && nativeDomScope(program, node.expression.expression);
        const scopedDependencies = new Map<string, string>();
        if (root) {
          const origin = root.lookup.getSourceFile();
          const location = origin.getLineAndCharacterOfPosition(root.lookup.getStart(origin));
          const scope_source =
            relative(process.cwd(), origin.fileName).replaceAll('\\', '/') +
            ':' +
            String(location.line + 1) +
            ':' +
            String(location.character + 1);
          for (const value of possibilities) {
            const literal = value.isStringLiteral();
            const kind = literal ? 'scoped native DOM probe' : 'unresolved scoped native DOM probe';
            const key =
              root.selector +
              ' ' +
              method +
              '(' +
              (literal ? JSON.stringify(value.value) : argument.getText(source)) +
              ')';
            record(argument, kind, key, { scope_source });
            if (literal) scopedDependencies.set(value.value, kind + ' ' + key);
          }
        }
        const widgetSources =
          path.startsWith(promptEditorRoot) && browserSelector
            ? possibilities.map((value) =>
                value.isStringLiteral() ? widgetSelectors(value.value) : [],
              )
            : [];
        if (widgetSources.length && widgetSources.every((origins) => origins.length)) {
          for (const { selector: widgetSelector, declaration: emission } of widgetSources.flat()) {
            const producer = relative(process.cwd(), emission.getSourceFile().fileName).replaceAll(
              '\\',
              '/',
            );
            record(emission, 'prompt editor widget element', widgetSelector);
            record(argument, 'prompt editor widget lookup', widgetSelector, {
              declaration_owner: producer,
            });
            if (declaration)
              record(declaration, 'prompt editor widget lookup', widgetSelector, {
                declaration_owner: producer,
              });
          }
        } else if (
          !possibilities.every(
            (value) =>
              value.isStringLiteral() && productDomLookup(value.value, method === 'getElementById'),
          )
        ) {
          const owner =
            declaration &&
            relative(process.cwd(), declaration.getSourceFile().fileName).replaceAll('\\', '/');
          for (const value of possibilities) {
            if (
              value.isStringLiteral() &&
              !productDomLookup(value.value, method === 'getElementById')
            ) {
              record(
                argument,
                'DOM probe',
                method === 'getElementById' ? 'ID=' + value.value : value.value,
                {
                  scoped_dependency: scopedDependencies.get(value.value),
                  ...(owner && authored.has(owner)
                    ? {
                        declaration_owner: owner,
                        native_dependency: exactNativeLandmark(value.value),
                      }
                    : browserSelector
                      ? { native_dependency: exactNativeLandmark(value.value) }
                      : undefined),
                },
              );
            }
          }
          if (declaration && owner && authored.has(owner) && type.isStringLiteral()) {
            const native_dependency = exactNativeLandmark(type.value);
            record(declaration, 'DOM selector declaration', type.value, { native_dependency });
            record(argument, 'DOM lookup', selector, {
              scoped_dependency: scopedDependencies.get(type.value),
              declaration_owner: owner,
              native_dependency,
            });
          } else {
            const native_dependency =
              browserSelector && type.isStringLiteral()
                ? exactNativeLandmark(type.value)
                : undefined;
            record(argument, 'DOM lookup', selector, {
              scoped_dependency: type.isStringLiteral()
                ? scopedDependencies.get(type.value)
                : undefined,
              native_dependency,
            });
          }
        }
      }
      if (
        node.expression.expression.getText(source) === 'Reflect' &&
        node.arguments[1] &&
        ts.isStringLiteral(node.arguments[1])
      ) {
        record(node, 'dynamic member', node.arguments[1].text);
      }
    }
    const convention = bundleConvention(node);
    if (convention) record(node, 'host bundle source convention', convention);
    if (
      /Comfy(RuntimeModuleLoader|SlotOffsetSync)\.ts$/.test(source.fileName) &&
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      (ts.isRegularExpressionLiteral(node.initializer) || ts.isStringLiteral(node.initializer))
    ) {
      const convention = bundleConvention(node.initializer);
      record(
        node,
        'bundle discovery',
        node.initializer.getText(source),
        convention
          ? { native_dependency: 'host bundle source convention ' + convention }
          : undefined,
      );
    }
    for (const symbol of projectedLayoutSymbols(node))
      record(node, 'host layout source symbol', symbol);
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
      const registry = indexedWorkspaceRegistry(checker, node);
      if (registry) recordMember(registry.argument, registry.key, registry.receiver);
      const indirectRequest = indirectNativeRequest(checker, program, node);
      if (indirectRequest?.[0])
        recordRequestAddress(requestRoutes, indirectRequest[0], indirectRequest[1], record);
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

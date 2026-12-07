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
/**
 * Keep SugarCubes' own elements out of a host stylesheet reset.
 *
 * A newer Comfy ships a stylesheet reset that gives every element no margin, no padding and a
 * solid zero-width border, and beside it resets element defaults such as a button's fill, a
 * heading's size and an image's display. A rule of the page outranks the styles a web component
 * keeps inside its shadow root, so the reset strips the padding and borders SugarCubes' Fluent and
 * own components give themselves, and it changes every element SugarCubes builds. The box reset
 * and the element rules beside it are narrowed to skip SugarCubes' elements, which keep what they
 * have on a host without the reset; every Comfy element is reset as before, and a host without
 * the reset is untouched.
 */
/** The custom elements SugarCubes defines; their own shadow styles set their box. */
export const SUGARCUBES_ELEMENT_TAGS = [
    'fluent-button',
    'fluent-checkbox',
    'fluent-menu-item',
    'fluent-menu-list',
    'fluent-slider',
    'fluent-tab',
    'fluent-tablist',
    'fluent-text-input',
    'fluent-textarea',
    'sc-gimp-button',
    'sc-gimp-checkbox',
    'sc-gimp-frame',
    'sc-gimp-scale',
    'sc-gimp-search',
    'sc-gimp-slider',
    'sc-gimp-tabs',
    'sc-photopro-search',
    'sc-photopro-tabs',
    'sc-spectrum-editor-field',
    'sc-spectrum-menu-item',
    'sc-spectrum-search',
    'sc-spectrum-slider',
    'sc-spectrum-switch',
    'sc-spectrum-tabs',
    'sc-spectrum-workflow-tab',
    'sc-workflow-tab',
    'sc-workflow-tablist',
];
/** The elements SugarCubes builds: its custom elements and those carrying its class prefixes. */
export const SUGARCUBES_OWNED_ELEMENTS = [
    ...SUGARCUBES_ELEMENT_TAGS,
    '[class^="sc-"]',
    '[class*=" sc-"]',
    '[class^="sugarcubes-"]',
    '[class*=" sugarcubes-"]',
    '[data-sc-scroll-step]',
].join(', ');
/** One part of a universal selector: every element, or a pseudo-element of every element. */
const UNIVERSAL_PART = /^\*?(?:::?(before|after))?$/;
/** The declarations a box reset makes, written as shorthands or as their first longhand. */
const BOX_RESET_DECLARATIONS = [
    /(?:^|[;\s])margin(?:-top)?\s*:/,
    /(?:^|[;\s])padding(?:-top)?\s*:/,
    /(?:^|[;\s])border(?:-top)?(?:-style)?\s*:/,
];
/** One part of an element-default selector: a bare element name such as `button` or `h1`. */
const ELEMENT_PART = /^[a-z][a-z0-9]*$/;
/** Read every rule list of a stylesheet, including those inside layers, media and supports. */
function* ruleLists(rules) {
    const own = [];
    for (const rule of Array.from(rules)) {
        if ('selectorText' in rule)
            own.push(rule);
        else if ('cssRules' in rule)
            yield* ruleLists(rule.cssRules);
    }
    yield own;
}
/** Form controls, which take the text of their surroundings on every host. */
const FORM_CONTROLS = new Set(['button', 'input', 'select', 'optgroup', 'textarea']);
/** Recognize a rule that sets defaults for elements named only by their tag. */
function isElementDefaults(rule) {
    return rule.selectorText.split(',').every((part) => ELEMENT_PART.test(part.trim()));
}
/**
 * Narrow one element-default rule to skip the owned elements. A rule for form controls keeps
 * giving every control its surroundings' text, as every host does, and only the rest of it
 * moves to a narrowed copy beside it.
 */
function narrowElementDefaults(rule) {
    const narrowedSelector = ownedElementExclusion(rule.selectorText);
    const formControls = rule.selectorText.split(',').every((part) => FORM_CONTROLS.has(part.trim()));
    if (!formControls) {
        rule.selectorText = narrowedSelector;
        return;
    }
    const declarations = Array.from(rule.style, (name) => [name, rule.style.getPropertyValue(name)]);
    const own = declarations.filter(([, value]) => value !== 'inherit');
    if (!own.length)
        return;
    for (const [name] of own)
        rule.style.removeProperty(name);
    const parent = rule.parentRule ?? rule.parentStyleSheet;
    if (!parent)
        return;
    const index = Array.from(parent.cssRules).indexOf(rule);
    parent.insertRule(`${narrowedSelector} { ${own.map(([name, value]) => `${name}: ${value}`).join('; ')} }`, index + 1);
}
/** Recognize a rule that resets the margin, padding and border of every element. */
function isUniversalBoxReset(rule) {
    const parts = rule.selectorText.split(',').map((part) => part.trim());
    return (parts.includes('*') &&
        parts.every((part) => UNIVERSAL_PART.test(part)) &&
        BOX_RESET_DECLARATIONS.every((declaration) => declaration.test(rule.style.cssText)));
}
/** Rewrite a universal selector to skip the owned elements, keeping its zero specificity. */
function ownedExclusion(selectorText) {
    return selectorText
        .split(',')
        .map((part) => {
        const pseudo = UNIVERSAL_PART.exec(part.trim())?.[1];
        return `:where(:not(${SUGARCUBES_OWNED_ELEMENTS}))${pseudo ? '::' + pseudo : ''}`;
    })
        .join(', ');
}
/** Rewrite an element-default selector to skip the owned elements, keeping its specificity. */
function ownedElementExclusion(selectorText) {
    return selectorText
        .split(',')
        .map((part) => `${part.trim()}:where(:not(${SUGARCUBES_OWNED_ELEMENTS}))`)
        .join(', ');
}
/**
 * Narrow every universal box reset in the document's readable stylesheets, and the element
 * defaults the same reset sets beside it, to skip SugarCubes' elements. Element rules elsewhere
 * are the host's own styling and stay as they are. A rewritten reset is no longer universal, so
 * calling this again changes nothing. Returns how many rules were narrowed.
 */
export function excludeOwnedElementsFromHostReset(documentRef) {
    let narrowed = 0;
    for (const sheet of Array.from(documentRef.styleSheets)) {
        let rules;
        try {
            rules = sheet.cssRules;
        }
        catch {
            // A stylesheet from another origin cannot be read; Comfy serves its reset from its own.
            continue;
        }
        for (const list of ruleLists(rules)) {
            if (!list.some(isUniversalBoxReset))
                continue;
            for (const rule of list)
                if (isUniversalBoxReset(rule)) {
                    rule.selectorText = ownedExclusion(rule.selectorText);
                    narrowed += 1;
                }
                else if (isElementDefaults(rule)) {
                    narrowElementDefaults(rule);
                    narrowed += 1;
                }
        }
    }
    return narrowed;
}

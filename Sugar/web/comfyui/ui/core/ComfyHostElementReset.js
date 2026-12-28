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
 * Keep SugarCubes' own elements out of the defaults a host stylesheet gives every element.
 *
 * A newer Comfy ships a stylesheet reset that gives every element no margin, no padding and a
 * solid zero-width border, and beside it resets element defaults such as a button's fill, a
 * heading's size and an image's display. Since frontend 1.58 its stylesheet also gives every
 * element's border one colour and every form control the text of its surroundings, with or
 * without that reset. A rule of the page outranks the styles a web component keeps inside its
 * shadow root, so these strip the padding and borders the components SugarCubes registers give
 * themselves, and they change every element SugarCubes builds. Each is narrowed to skip
 * SugarCubes' elements, which keep what they have on a host without them; every Comfy element is
 * styled as before, and a host without such rules is untouched.
 */
/** The custom elements SugarCubes registers; their own shadow styles set their box. */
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
    'sp-action-button',
    'sp-checkbox',
    'sp-menu',
    'sp-menu-item',
    'sp-switch',
    'sp-tab',
];
/** The classes SugarCubes gives its elements. */
const OWNED_CLASSES = [
    '[class^="sc-"]',
    '[class*=" sc-"]',
    '[class^="sugarcubes-"]',
    '[class*=" sugarcubes-"]',
];
/**
 * The elements SugarCubes builds: its custom elements, those carrying its class prefixes with
 * their plain children, and the plain controls it places in Comfy's fields.
 */
export const SUGARCUBES_OWNED_ELEMENTS = [
    ...SUGARCUBES_ELEMENT_TAGS,
    ...OWNED_CLASSES,
    ...OWNED_CLASSES.map((owned) => `${owned} > :not([class])`),
    '[data-sc-button]',
    '[data-sc-boolean-checkbox]',
    '[data-sc-boolean-segment]',
    '[data-sc-scroll-step]',
    '[data-sc-seed-menu]',
    '[data-sc-seed-toggle]',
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
/** Form controls, to which a browser gives text of its own. */
const FORM_CONTROLS = new Set(['button', 'input', 'select', 'optgroup', 'textarea']);
/** The declaration that takes the surrounding text, written as a shorthand or as its longhand. */
const SURROUNDING_TEXT = /(?:^|[;\s])font(?:-size)?\s*:\s*inherit/;
/** Recognize a rule that sets defaults for elements named only by their tag. */
function isElementDefaults(rule) {
    return rule.selectorText.split(',').every((part) => ELEMENT_PART.test(part.trim()));
}
/** Recognize a rule that gives every form control the text of its surroundings. */
function givesControlsSurroundingText(rule) {
    const parts = new Set(rule.selectorText.split(',').map((part) => part.trim()));
    return (parts.size === FORM_CONTROLS.size &&
        [...parts].every((part) => FORM_CONTROLS.has(part)) &&
        SURROUNDING_TEXT.test(rule.style.cssText));
}
/** Recognize a rule for every element, with or without its pseudo-elements. */
function isUniversal(rule) {
    const parts = rule.selectorText.split(',').map((part) => part.trim());
    return parts.includes('*') && parts.every((part) => UNIVERSAL_PART.test(part));
}
/** Recognize a rule that resets the margin, padding and border of every element. */
function isUniversalBoxReset(rule) {
    return (isUniversal(rule) &&
        BOX_RESET_DECLARATIONS.every((declaration) => declaration.test(rule.style.cssText)));
}
/** Recognize a rule outside the box reset that colours the border of every element. */
function givesEveryElementABorderColor(rule) {
    return (isUniversal(rule) && !isUniversalBoxReset(rule) && !!rule.style.getPropertyValue('border-color'));
}
/** Move a universal rule's border colour to a copy beside it that skips the owned elements. */
function narrowBorderColor(rule) {
    const parent = rule.parentRule ?? rule.parentStyleSheet;
    if (!parent)
        return;
    const color = rule.style.getPropertyValue('border-color');
    rule.style.removeProperty('border-color');
    parent.insertRule(`${ownedExclusion(rule.selectorText)} { border-color: ${color} }`, Array.from(parent.cssRules).indexOf(rule) + 1);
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
 * Narrow every universal box reset in the document's readable stylesheets, the element defaults
 * the same reset sets beside it, and the border colour and form control text a stylesheet gives
 * every element, to skip SugarCubes' elements. Element rules elsewhere are the host's own styling
 * and stay as they are. A rewritten rule is no longer recognized, so calling this again changes
 * nothing. Returns how many rules were narrowed.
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
            const besideReset = list.some(isUniversalBoxReset);
            for (const rule of list) {
                if (isUniversalBoxReset(rule))
                    rule.selectorText = ownedExclusion(rule.selectorText);
                else if (givesEveryElementABorderColor(rule))
                    narrowBorderColor(rule);
                else if (besideReset ? isElementDefaults(rule) : givesControlsSurroundingText(rule))
                    rule.selectorText = ownedElementExclusion(rule.selectorText);
                else
                    continue;
                narrowed += 1;
            }
        }
    }
    return narrowed;
}

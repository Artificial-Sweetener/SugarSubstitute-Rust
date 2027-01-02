/** @jest-environment jsdom */
import { afterEach, expect, test } from '@jest/globals';
import { resolveVueElement } from '../../../frontend/comfyui/ui/surface/ComfyVueTree.js';
import { resolveNativeFieldForm } from '../../../frontend/comfyui/ui/surface/appearance/NativeFieldForm.js';
import {
  CAPTIONED_FIELD,
  NativeFieldCaptions,
} from '../../../frontend/comfyui/ui/surface/appearance/NativeFieldCaptions.js';

afterEach(() => document.body.replaceChildren());

/** Measure captions as ten pixels a character. */
const textWidth = (caption: HTMLElement): number => (caption.textContent ?? '').length * 10;

/** Build a field whose layout puts the caption beside the value. */
function besideForm() {
  const row = document.createElement('div');
  const layout = document.createElement('div');
  const label = document.createElement('div');
  label.dataset.testid = 'widget-layout-field-label';
  const value = document.createElement('div');
  const control = document.createElement('div');
  value.append(control);
  layout.append(label, value);
  row.append(layout);
  return { row, layout, label, value, control };
}

/** Build a field whose label sits inside the value's own frame, beside its steppers. */
function inlineForm(text = 'steps') {
  const fields = document.createElement('div');
  fields.dataset.scStyleFields = '';
  const row = document.createElement('div');
  const slot = document.createElement('div');
  const container = document.createElement('div');
  const control = document.createElement('div');
  const stepper = document.createElement('button');
  const label = document.createElement('label');
  label.dataset.part = 'widget-label';
  label.htmlFor = 'v-1';
  label.textContent = text;
  const value = document.createElement('div');
  control.append(stepper, label, value);
  container.append(control);
  row.append(slot, container);
  fields.append(row);
  document.body.append(fields);
  return { fields, row, slot, container, control, label };
}

test('a field laid out beside its caption keeps that layout, caption and value', () => {
  const { row, layout, label, value, control } = besideForm();
  expect(resolveNativeFieldForm(row, control, layout)).toEqual({
    layout,
    value,
    caption: label,
    inlineLabel: null,
  });
  expect(resolveNativeFieldForm(row, control, null)).toBeNull();
});

test('a field framing its own label is laid out by its row with its container as the value', () => {
  const { row, container, control, label } = inlineForm();
  expect(resolveNativeFieldForm(row, control, control)).toEqual({
    layout: row,
    value: container,
    caption: null,
    inlineLabel: label,
  });
});

/** Annotate an inline field the way the card adapter does. */
function annotate(field: ReturnType<typeof inlineForm>): void {
  field.row.dataset.scStyleLayout = '';
  field.container.dataset.scStyleValue = '';
  field.label.dataset.scStyleInlineLabel = '';
}

test('a seed caption stays outside the native tooltip fragment across redraws', () => {
  const field = inlineForm('Seed');
  annotate(field);
  const { row, container } = field;
  const start = document.createTextNode('');
  const end = document.createTextNode('');
  container.before(start, document.createComment('v-if'), document.createTextNode(''));
  container.after(end);
  const widget = { el: start, component: { subTree: { el: start, anchor: end } } };
  const captions = new NativeFieldCaptions(textWidth);
  for (let pass = 0; pass < 2; pass++) {
    captions.reconcile(row);
    expect(resolveVueElement(widget)).toBe(container);
    expect(start.previousSibling).toBe(row.querySelector('[data-sc-field-caption]'));
  }
  captions.release(row);
  expect(resolveVueElement(widget)).toBe(container);
});

test('captions follow the inline label and leave with it', () => {
  const field = inlineForm();
  annotate(field);
  const captions = new NativeFieldCaptions(textWidth);
  captions.reconcile(document.body);
  captions.settle();
  const caption = field.row.querySelector<HTMLLabelElement>('[data-sc-field-caption]');
  expect(caption?.textContent).toBe('steps');
  expect(caption?.htmlFor).toBe('v-1');
  expect(caption?.hasAttribute('data-sc-style-caption')).toBe(true);
  expect(caption?.nextElementSibling).toBe(field.container);
  expect(field.fields.style.getPropertyValue('--sc-field-caption-width')).toBe('80px');
  field.label.textContent = 'Steps';
  captions.reconcile(document.body);
  captions.settle();
  expect(field.row.querySelectorAll('[data-sc-field-caption]')).toHaveLength(1);
  expect(caption?.textContent).toBe('Steps');
  delete field.label.dataset.scStyleInlineLabel;
  captions.reconcile(document.body);
  captions.settle();
  expect(caption?.isConnected).toBe(false);
  expect(field.fields.style.getPropertyValue('--sc-field-caption-width')).toBe('');
});

test('releasing or clearing a root returns its fields to the native label', () => {
  const first = inlineForm('seed');
  const second = inlineForm('cfg');
  annotate(first);
  annotate(second);
  const captions = new NativeFieldCaptions(textWidth);
  captions.reconcile(first.fields);
  captions.reconcile(second.fields);
  captions.settle();
  captions.release(first.fields);
  expect(first.row.querySelector('[data-sc-field-caption]')).toBeNull();
  expect(second.row.querySelector('[data-sc-field-caption]')?.textContent).toBe('cfg');
  captions.clear();
  expect(document.querySelector('[data-sc-field-caption]')).toBeNull();
  expect(second.fields.style.getPropertyValue('--sc-field-caption-width')).toBe('');
});

test('a card shares one caption column as wide as its widest caption', () => {
  const short = inlineForm('cfg');
  const long = inlineForm('match_image_size');
  annotate(short);
  annotate(long);
  short.fields.append(long.row);
  const captions = new NativeFieldCaptions(textWidth);
  captions.reconcile(short.fields);
  captions.settle();
  expect(short.fields.style.getPropertyValue('--sc-field-caption-width')).toBe('160px');
  long.label.textContent = 'size';
  captions.reconcile(short.fields);
  captions.settle();
  expect(short.fields.style.getPropertyValue('--sc-field-caption-width')).toBe('80px');
});

test('a label outside an annotated value is left uncaptioned', () => {
  const field = inlineForm();
  field.row.dataset.scStyleLayout = '';
  field.label.dataset.scStyleInlineLabel = '';
  new NativeFieldCaptions(textWidth).reconcile(document.body);
  expect(document.querySelector('[data-sc-field-caption]')).toBeNull();
});

test('a control mounted inside a field is captioned by its own scope, once', () => {
  const field = inlineForm('sampler_name');
  annotate(field);
  const nested = inlineForm('sampler_name link or value');
  annotate(nested);
  nested.row.classList.add('sugarcubes-native-widget');
  field.control.append(nested.row);
  const card = new NativeFieldCaptions(textWidth);
  const widget = new NativeFieldCaptions(textWidth);
  card.reconcile(field.fields);
  widget.reconcile(nested.row);
  card.reconcile(field.fields);
  const captions = (row: HTMLElement) =>
    [...row.children]
      .filter((child) => child.hasAttribute('data-sc-field-caption'))
      .map((caption) => caption.textContent);
  expect(captions(field.row)).toEqual(['sampler_name']);
  expect(captions(nested.row)).toEqual(['sampler_name link or value']);
});

test('a captioned field says so itself, through a replaced label and until its caption leaves', () => {
  const field = inlineForm('seed');
  annotate(field);
  const captions = new NativeFieldCaptions(textWidth);
  captions.reconcile(document.body);
  expect(field.row.matches(CAPTIONED_FIELD)).toBe(true);
  const label = field.label.cloneNode(true) as HTMLLabelElement;
  field.label.replaceWith(label);
  captions.reconcile(document.body);
  expect(field.row.querySelectorAll('[data-sc-field-caption]')).toHaveLength(1);
  expect(field.row.matches(CAPTIONED_FIELD)).toBe(true);
  delete label.dataset.scStyleInlineLabel;
  captions.reconcile(document.body);
  expect(field.row.matches(CAPTIONED_FIELD)).toBe(false);
  label.dataset.scStyleInlineLabel = '';
  captions.reconcile(document.body);
  captions.clear();
  expect(field.row.matches(CAPTIONED_FIELD)).toBe(false);
});

test('the captions of a batch are measured together, after the last of its cards has them', () => {
  const cards = [inlineForm('cfg'), inlineForm('match_image_size')];
  cards.forEach(annotate);
  const shown: number[] = [];
  const captions = new NativeFieldCaptions((caption) => {
    shown.push(document.querySelectorAll('[data-sc-field-caption]').length);
    return textWidth(caption);
  });
  for (const card of cards) captions.reconcile(card.fields);
  expect(shown).toEqual([]);
  captions.settle();
  expect(shown).toEqual([2, 2]);
  expect(
    cards.map(({ fields }) => fields.style.getPropertyValue('--sc-field-caption-width')),
  ).toEqual(['80px', '160px']);
  captions.settle();
  expect(shown).toHaveLength(2);
});

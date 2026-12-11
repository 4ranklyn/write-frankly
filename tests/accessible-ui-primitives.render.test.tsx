import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SelectableListItem } from '@/components/ui/SelectableListItem';
import { IconActionButton } from '@/components/ui/IconActionButton';
import { RadioCardGroup } from '@/components/ui/RadioCardGroup';

describe('Accessible UI Primitives Rendered HTML Semantics', () => {
  it('renders SelectableListItem as <li> containing <button type="button"> with aria-current="true" when selected', () => {
    const html = renderToStaticMarkup(
      <ul>
        <SelectableListItem id="entry-item-1" isSelected>
          <span>First reflection</span>
        </SelectableListItem>
        <SelectableListItem id="entry-item-2" isSelected={false}>
          <span>Second reflection</span>
        </SelectableListItem>
      </ul>
    );

    expect(html).toContain('<li class="list-none"><button type="button" aria-current="true"');
    expect(html).toContain('id="entry-item-1"');
    expect(html).toContain('focus-visible:ring-2');
    expect(html).toContain('id="entry-item-2"');
    // Second item must not have aria-current
    const secondButton = html.slice(html.indexOf('entry-item-2') - 120);
    expect(secondButton).not.toContain('aria-current="true"');
  });

  it('renders IconActionButton with type="button", aria-label, aria-hidden icon wrapper, and focus reveal classes', () => {
    const html = renderToStaticMarkup(
      <IconActionButton
        id="copy-msg-btn-42"
        aria-label="Copy message"
        revealOnHoverOrFocus
      >
        <svg data-icon="copy" />
      </IconActionButton>
    );

    expect(html).toContain('<button type="button"');
    expect(html).toContain('id="copy-msg-btn-42"');
    expect(html).toContain('aria-label="Copy message"');
    expect(html).toContain('title="Copy message"');
    expect(html).toContain('opacity-0');
    expect(html).toContain('group-hover:opacity-100');
    expect(html).toContain('group-focus-within:opacity-100');
    expect(html).toContain('focus:opacity-100');
    expect(html).toContain('focus-visible:opacity-100');
    expect(html).toContain('focus-visible:ring-2');
    expect(html).toContain('<span aria-hidden="true"');
  });

  it('renders RadioCardGroup with <fieldset>, <legend>, native checked radio inputs, and paired <label> cards', () => {
    const html = renderToStaticMarkup(
      <RadioCardGroup
        name="persona-group"
        legend="Core Persona"
        value="pragmatic_coach"
        onChange={() => {}}
        options={[
          {
            value: 'warm_confidant',
            cardId: 'personality-card-warm_confidant',
            testId: 'personality-card-warm-confidant',
          },
          {
            value: 'pragmatic_coach',
            cardId: 'personality-card-pragmatic_coach',
            testId: 'personality-card-objective-challenger',
          },
          {
            value: 'socratic_inquirer',
            cardId: 'personality-card-socratic_inquirer',
            testId: 'personality-card-socratic-inquirer',
          },
        ]}
        renderCard={(option, { isSelected }) => (
          <span>
            {option.value}:{isSelected ? 'selected' : 'unselected'}
          </span>
        )}
      />
    );

    expect(html).toContain('<fieldset');
    expect(html).toContain('<legend');
    expect(html).toContain('Core Persona</legend>');
    expect(html).toContain('type="radio"');
    expect(html).toContain('name="persona-group"');
    expect(html).toContain('class="peer sr-only"');
    expect(html).toContain('peer-focus-visible:ring-2');
    expect(html).toContain('id="personality-card-warm_confidant"');
    expect(html).toContain('data-testid="personality-card-objective-challenger"');
    expect(html).toMatch(/<input[^>]*id="persona-group-pragmatic_coach"[^>]*checked=""/);
    expect(html).not.toMatch(/<input[^>]*id="persona-group-warm_confidant"[^>]*checked=""/);
    expect(html).not.toMatch(/<input[^>]*id="persona-group-socratic_inquirer"[^>]*checked=""/);
    expect(html).toContain('for="persona-group-pragmatic_coach"');
    expect(html).toContain('pragmatic_coach:selected');
    expect(html).toContain('warm_confidant:unselected');
  });
});

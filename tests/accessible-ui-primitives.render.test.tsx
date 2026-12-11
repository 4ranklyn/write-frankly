import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SelectableListItem } from '@/components/ui/SelectableListItem';
import { IconActionButton } from '@/components/ui/IconActionButton';
import { RadioCardGroup } from '@/components/ui/RadioCardGroup';
import { FormField } from '@/components/ui/FormField';
import { IconButton } from '@/components/ui/IconButton';
import { ToggleButton } from '@/components/ui/ToggleButton';
import { StatusRegion } from '@/components/ui/StatusRegion';
import { NotificationToggle } from '@/components/NotificationSettings';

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

  it('renders FormField with auto-generated useId() binding <label htmlFor> to child <select>', () => {
    const html = renderToStaticMarkup(
      <FormField label="Current Mood" labelClassName="text-zinc-500">
        <select defaultValue="thoughtful">
          <option value="thoughtful">Thoughtful</option>
        </select>
      </FormField>
    );

    const forMatch = html.match(/<label for="([^"]+)"[^>]*>Current Mood<\/label>/);
    expect(forMatch).not.toBeNull();
    const generatedId = forMatch![1];
    expect(generatedId.length).toBeGreaterThan(0);
    expect(html).toContain(`<select id="${generatedId}"`);
  });

  it('renders FormField with explicit id, visuallyHidden sr-only label, and render-prop children', () => {
    const html = renderToStaticMarkup(
      <FormField id="sidebar-search-input" label="Search reflections" visuallyHidden>
        {({ id }) => <input id={id} type="text" placeholder="Search..." />}
      </FormField>
    );

    expect(html).toContain('<label for="sidebar-search-input" class="sr-only">Search reflections</label>');
    expect(html).toContain('<input id="sidebar-search-input" type="text"');
  });

  it('renders IconButton with type="button", aria-label, focus-visible ring, and aria-hidden icon wrapper', () => {
    const html = renderToStaticMarkup(
      <IconButton ariaLabel="Close install instructions" className="p-1">
        <svg data-icon="close" />
      </IconButton>
    );

    expect(html).toContain('<button type="button" aria-label="Close install instructions"');
    expect(html).toContain('focus-visible:ring-2');
    expect(html).toContain('<span aria-hidden="true"');
  });

  it('renders ToggleButton with type="button" and aria-pressed reflecting pressed prop', () => {
    const pressedHtml = renderToStaticMarkup(
      <ToggleButton id="filter-mood-all" pressed={true}>
        All
      </ToggleButton>
    );
    const unpressedHtml = renderToStaticMarkup(
      <ToggleButton id="filter-mood-grateful" pressed={false}>
        Grateful
      </ToggleButton>
    );

    expect(pressedHtml).toContain('<button type="button" aria-pressed="true"');
    expect(pressedHtml).toContain('id="filter-mood-all"');
    expect(pressedHtml).toContain('focus-visible:ring-2');
    expect(unpressedHtml).toContain('<button type="button" aria-pressed="false"');
    expect(unpressedHtml).toContain('id="filter-mood-grateful"');
  });

  it('renders StatusRegion with role="status", aria-live="polite", sr-only message, and no aria-label', () => {
    const divHtml = renderToStaticMarkup(
      <StatusRegion id="debrief-loading-shimmer" message="AI is generating reflection debrief">
        <div aria-hidden="true">dots</div>
      </StatusRegion>
    );
    const spanHtml = renderToStaticMarkup(
      <StatusRegion as="span" id="desktop-autosave-indicator" message="Saved">
        <span aria-hidden="true">✓</span>
      </StatusRegion>
    );

    expect(divHtml).toContain('<div role="status" aria-live="polite" aria-atomic="true" id="debrief-loading-shimmer">');
    expect(divHtml).toContain('<span class="sr-only">AI is generating reflection debrief</span>');
    expect(divHtml).not.toContain('aria-label=');

    expect(spanHtml).toContain('<span role="status" aria-live="polite" aria-atomic="true" id="desktop-autosave-indicator">');
    expect(spanHtml).toContain('<span class="sr-only">Saved</span>');
    expect(spanHtml).not.toContain('aria-label=');
  });

  it('renders NotificationToggle with aria-pressed and stable accessible name in both states', () => {
    const enabledHtml = renderToStaticMarkup(
      <NotificationToggle enabled={true} onToggle={() => {}} />
    );
    const disabledHtml = renderToStaticMarkup(
      <NotificationToggle enabled={false} onToggle={() => {}} />
    );

    expect(enabledHtml).toContain('aria-pressed="true"');
    expect(enabledHtml).toContain('aria-label="Sync to Channel"');
    expect(disabledHtml).toContain('aria-pressed="false"');
    expect(disabledHtml).toContain('aria-label="Sync to Channel"');
  });
});

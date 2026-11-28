import { browser, expect } from '@wdio/globals';
import { afterEach, before, beforeEach, describe, it } from 'mocha';

import { Callout, DEFAULT_SETTINGS } from '../../src/settings';
import {
  clickIconInMenu,
  clickMarkerSegment,
  closeSettings,
  ensureEditingMode,
  ensureReadingMode,
  getSettings,
  iconMenuGeometry,
  isMobile,
  markerToggle,
  openNote,
  openPluginSettings,
  placeCursor,
  searchIconMenuFor,
  setSettings,
} from '../helpers';

/**
 * #74: a callout's marker can show its character, an icon, or nothing, chosen
 * with the three-segment toggle in its settings row. With nothing, only the
 * callout's color is left: no marker in Live Preview or reading view, on a
 * list item or a highlight. Source mode still shows the character, and a tag
 * callout keeps its tag, which is text the user wrote rather than a marker.
 */

/** `&` hidden, `!` hidden with an icon kept for later, the rest as shipped. */
function withHiddenMarkers(): Callout[] {
  return DEFAULT_SETTINGS.map((c) => {
    if (c.char === '&') return { ...c, hideMarker: true };
    if (c.char === '!') return { ...c, hideMarker: true, icon: 'lucide-star' };
    return { ...c };
  });
}

interface Drawn {
  /** Whether the item is a callout at all. */
  callout: boolean;
  /** Whether a marker element is drawn on it. */
  marker: boolean;
  /** The text a reader sees after the bullet, leading space included. */
  text: string;
}

/** How the line or item whose text contains `needle` is drawn. */
function drawn(view: 'editor' | 'reading', needle: string): Promise<Drawn> {
  return browser.executeObsidian(
    (_, v: string, n: string) => {
      const selector =
        v === 'editor'
          ? '.markdown-source-view.is-live-preview .cm-line'
          : '.markdown-reading-view li';
      const el = Array.from(document.querySelectorAll<HTMLElement>(selector))
        .filter((e) => e.offsetParent !== null)
        .find((e) => (e.textContent ?? '').includes(n));
      if (!el) throw new Error(`No ${v} line with "${n}"`);

      let text = '';
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (parent?.closest('.cm-formatting-list, .list-bullet')) continue;
        text += node.nodeValue;
      }
      return {
        callout: el.classList.contains('lc-list-callout'),
        marker: !!el.querySelector('.lc-list-marker'),
        text,
      };
    },
    view,
    needle
  );
}

/** Highlight markers drawn in the current view. */
function highlightMarkers(view: 'editor' | 'reading'): Promise<number> {
  return browser.executeObsidian(
    (_, v: string) =>
      document.querySelectorAll(
        v === 'editor'
          ? '.markdown-source-view.is-live-preview .lc-highlight-marker'
          : '.markdown-reading-view .lc-highlight-marker'
      ).length,
    view
  );
}

describe('Hidden callout markers', function () {
  before(async function () {
    await browser.reloadObsidian({ vault: 'test/vaults/callouts' });
    await setSettings(withHiddenMarkers());
    await openNote('Callouts.md');
  });

  describe('in live preview', function () {
    before(async function () {
      await ensureEditingMode();
      // Off every highlight, so a highlight's marker would be drawn.
      await placeCursor(0, 0);
      await browser.$('.cm-line.lc-list-callout').waitForExist({
        timeout: 10000,
      });
    });

    it('draws the color but no marker, and drops the space', async function () {
      const line = await drawn('editor', 'Important');
      expect(line).toEqual({ callout: true, marker: false, text: 'Important' });
    });

    it('hides the marker of a callout that keeps an icon', async function () {
      const line = await drawn('editor', 'Warning');
      expect(line.callout).toBe(true);
      expect(line.marker).toBe(false);
    });

    it('still draws the other callouts their markers', async function () {
      const line = await drawn('editor', 'Question');
      expect(line).toEqual({ callout: true, marker: true, text: '? Question' });
    });

    it('draws a hidden highlight marker as nothing', async function () {
      // `==! inline==` is the note's only highlight, and `!` is hidden.
      expect(await highlightMarkers('editor')).toBe(0);
      const line = await drawn('editor', 'inline');
      expect(line.text).toContain('highlight');
      expect(line.text).not.toContain('!');
    });
  });

  describe('in reading mode', function () {
    before(async function () {
      await ensureReadingMode();
      await browser.$('li.lc-list-callout').waitForExist({ timeout: 10000 });
    });

    it('draws the color but no marker, and drops the space', async function () {
      const item = await drawn('reading', 'Important');
      expect(item).toEqual({ callout: true, marker: false, text: 'Important' });
    });

    it('still draws the other callouts their markers', async function () {
      const item = await drawn('reading', 'Question');
      expect(item.marker).toBe(true);
    });

    it('draws a hidden highlight marker as nothing', async function () {
      expect(await highlightMarkers('reading')).toBe(0);
    });
  });
});

describe('Marker toggle in the settings tab', function () {
  before(async function () {
    await browser.reloadObsidian({ vault: 'test/vaults/callouts' });
  });

  beforeEach(async function () {
    await setSettings(DEFAULT_SETTINGS.map((c) => ({ ...c })));
    await openPluginSettings();
  });

  afterEach(async function () {
    await closeSettings();
  });

  it('starts every callout on its character', async function () {
    const toggle = await markerToggle(0);
    expect(toggle).toMatchObject({
      active: 'char',
      iconLabel: 'Set icon',
      charText: '&',
      previewMarker: true,
    });
  });

  it('hides the marker, in the preview and in the settings', async function () {
    await clickMarkerSegment(0, 'none');

    const toggle = await markerToggle(0);
    expect(toggle.active).toBe('none');
    expect(toggle.previewMarker).toBe(false);
    expect(toggle.previewText.startsWith('Lorem')).toBe(true);
    expect((await getSettings())[0].hideMarker).toBe(true);

    await clickMarkerSegment(0, 'char');
    expect((await markerToggle(0)).active).toBe('char');
    expect((await getSettings())[0]).not.toHaveProperty('hideMarker');
  });

  it('brings an icon back in one click after hiding it', async function () {
    await setSettings(
      DEFAULT_SETTINGS.map((c, i) =>
        i === 0 ? { ...c, icon: 'lucide-star' } : { ...c }
      )
    );
    expect(await markerToggle(0)).toMatchObject({
      active: 'icon',
      iconLabel: 'Change icon',
    });

    await clickMarkerSegment(0, 'none');
    // Kept, so the icon segment can bring it back without the picker.
    expect((await getSettings())[0]).toMatchObject({
      icon: 'lucide-star',
      hideMarker: true,
    });
    expect((await markerToggle(0)).iconLabel).toBe('Show the icon');

    await clickMarkerSegment(0, 'icon');
    expect(await iconMenuGeometry()).toBeNull();
    expect((await getSettings())[0]).toEqual({
      ...DEFAULT_SETTINGS[0],
      icon: 'lucide-star',
    });
  });

  it('keeps the icon for the session when switched to the character', async function () {
    await setSettings(
      DEFAULT_SETTINGS.map((c, i) =>
        i === 0 ? { ...c, icon: 'lucide-star' } : { ...c }
      )
    );

    await clickMarkerSegment(0, 'char');
    // Not saved: a callout on its character has no icon in data.json.
    expect((await getSettings())[0]).not.toHaveProperty('icon');

    // Rebuilt rows, as reopening the tab (or an add, delete or reorder)
    // makes them, still have it.
    await closeSettings();
    await openPluginSettings();
    expect((await markerToggle(0)).iconLabel).toBe('Show the icon');

    await clickMarkerSegment(0, 'icon');
    expect((await getSettings())[0].icon).toBe('lucide-star');
  });

  it('opens the picker from the icon segment when there is no icon', async function () {
    await clickMarkerSegment(0, 'icon');
    await browser.waitUntil(async () => (await iconMenuGeometry()) !== null, {
      timeout: 10000,
      interval: 200,
      timeoutMsg: 'icon picker did not open',
    });

    await searchIconMenuFor('star', 'lucide-star');
    await clickIconInMenu('lucide-star');
    expect(await markerToggle(0)).toMatchObject({ active: 'icon' });
    expect((await getSettings())[0].icon).toBe('lucide-star');
  });

  it('keeps the toggle beside the character, or under it in a two-line phone row', async function () {
    const layout = await browser.executeObsidian(({ app }) => {
      const row = (app as any).setting.activeTab.containerEl.querySelector(
        '.lc-setting'
      ) as HTMLElement;
      const middle = (el: Element) => {
        const r = el.getBoundingClientRect();
        return (r.top + r.bottom) / 2;
      };
      // Every control under the preview, the list's own buttons included,
      // grouped into lines by where their middles sit.
      const middles = Array.from(
        row.querySelectorAll(
          '.lc-input-container > :not(.lc-callout-container), .setting-item-control > .extra-setting-button'
        )
      )
        // The phone row's line break has no height; it is not a control.
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        })
        .map(middle)
        .sort((a, b) => a - b);
      let lines = middles.length ? 1 : 0;
      for (let k = 1; k < middles.length; k++) {
        if (middles[k] - middles[k - 1] > 12) lines++;
      }
      const toggle = row.querySelector('.lc-marker-mode');
      const input = row.querySelector('.lc-input-container input[type="text"]');
      const colorToggle = row.querySelector('.lc-marker-color-mode');
      const sameLine = (a: Element | null, b: Element | null) =>
        !!a && !!b && Math.abs(middle(a) - middle(b)) < 12;
      return {
        lines,
        sameLineAsInput: sameLine(toggle, input),
        sameLineAsColorToggle: sameLine(toggle, colorToggle),
      };
    });
    expect(layout.sameLineAsColorToggle).toBe(true);
    if (await isMobile()) {
      // A phone row gives the character input its first line and the
      // marker toggles the second.
      expect(layout.sameLineAsInput).toBe(false);
      expect(layout.lines).toBe(2);
    } else {
      // Only the phone's is a fixed viewport, so the line count is checked
      // there only: a desktop test window is tiled with others on the test
      // display and can be narrower than any real one.
      expect(layout.sameLineAsInput).toBe(true);
    }
  });
});

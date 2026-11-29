import {
  App,
  ButtonComponent,
  ColorComponent,
  ExtraButtonComponent,
  Modal,
  Notice,
  Platform,
  PluginSettingTab,
  Setting,
  SettingDefinitionItem,
  SettingDefinitionRender,
  TextComponent,
  debounce,
  setIcon,
  setTooltip,
} from 'obsidian';

import {
  CALLOUT_MANAGER_NAME,
  CalloutManagerImport,
  ConfirmCalloutManagerImportModal,
  calloutManagerAvailable,
  readCalloutManager,
} from './calloutManager';
import { allIconIds, searchIcons } from './iconSearch';
import { ConfirmImportModal, LEGACY_PLUGIN_NAME } from './import';
import type ListCalloutsPlugin from './main';
import {
  Callout,
  DEFAULT_COLOR_NESTED_ITEMS,
  DEFAULT_HIDE_BULLETS,
  DEFAULT_TAG_CALLOUTS,
  HighlightSettings,
  NEW_CALLOUT_COLOR,
  calloutColorStyle,
  markerMode,
} from './settings';

// Build a static CM6 list line with callout markup applied
export function buildSettingCallout(root: HTMLElement, callout: Callout) {
  root.empty();
  root.createDiv(
    {
      cls: 'markdown-source-view cm-s-obsidian mod-cm6 is-readable-line-width is-live-preview',
    },
    (mockSrcView) => {
      mockSrcView.createDiv(
        {
          cls: 'HyperMD-list-line HyperMD-list-line-1 lc-list-callout cm-line',
          attr: {
            style: `text-indent: -8px; padding-left: 12px; ${calloutColorStyle(callout)}`,
          },
        },
        (mockListLine) => {
          mockListLine.createSpan(
            {
              cls: 'cm-formatting cm-formatting-list cm-formatting-list-ul cm-list-1',
            },
            (span) => {
              span.createSpan({ cls: 'list-bullet', text: '-' });
              span.appendText(' ');
            }
          );
          mockListLine.createSpan({ cls: 'lc-list-bg' });
          // With no marker the space after it goes too, as in the editor.
          const mode = markerMode(callout);
          if (mode !== 'none') {
            mockListLine.createSpan({ cls: 'lc-list-marker' }, (span) => {
              if (mode === 'icon') {
                setIcon(span, callout.icon);
              } else {
                span.appendText(callout.char);
              }
            });
          }
          mockListLine.createSpan({
            cls: 'cm-list-1',
            text: `${mode === 'none' ? '' : ' '}Lorem ipsum dolor sit amet, consectetur adipiscing elit.`,
          });
        }
      );
    }
  );
}

/**
 * How many icons the picker adds to its list at a time: a couple of screens,
 * so a flick of the wheel does not run into the end, and still cheap to
 * build.
 */
const ICON_PAGE_SIZE = 120;

/**
 * Build the icon picker for `anchorEl`, which it opens under (or over), and
 * return what opens it, or closes it when open. The caller decides when that
 * is: the marker toggle's icon segment only opens it when there is no icon
 * for the segment to bring back. The menu goes in after `insertAfter`, the
 * anchor's toggle rather than the segment itself, so it is not one of the
 * toggle's flex items; both are placed against the same container.
 */
function attachIconMenu(
  anchorEl: HTMLElement,
  insertAfter: HTMLElement,
  loadAllIcons: () => Promise<boolean>,
  onSelect: (icon: string) => void
): () => void {
  let menuRef: HTMLDivElement = null;
  const btnEl = anchorEl;

  // Undoes what opening the menu changed on its dialog, if anything.
  let restoreDialog = () => {};
  const closeMenu = () => {
    menuRef?.detach();
    menuRef = null;
    restoreDialog();
    restoreDialog = () => {};
  };

  return () => {
    // The settings tab has a scrolling pane around the row; a dialog
    // (NewCalloutModal) does not, and the two position the menu differently.
    const inDialog = !btnEl.closest('.vertical-tab-content');
    const destroyEventHandlers = () => {
      btnEl.win.removeEventListener('click', clickOutside);
    };
    const clickOutside = (e: MouseEvent) => {
      if (menuRef) {
        if (!menuRef.contains(e.targetNode)) {
          closeMenu();
          destroyEventHandlers();
        }
      } else {
        destroyEventHandlers();
      }
    };

    // The menu is a sibling of the button, positioned within the same
    // .lc-input-container, so the button's offsets are the menu's
    // coordinates as they are. That container scrolls with the rest of the
    // settings tab, and the menu along with it -- there is nothing to
    // correct for the tab's scroll position, and no need to follow it.
    const calcMenuPos = () => {
      if (inDialog) {
        // A dialog clips whatever overflows it (.modal is overflow: auto),
        // and the menu is taller than what sits under the button in one. So
        // in a dialog the menu is fixed to the viewport instead, which
        // nothing between it and the window can clip, and positioned from
        // the button's on-screen rect rather than its offsets. (Not in the
        // settings tab: on a phone its pane has will-change: transform,
        // which would make the pane the containing block for fixed too.)
        const b = btnEl.getBoundingClientRect();
        const bound = btnEl.closest('.modal')?.getBoundingClientRect();
        const root = btnEl.doc.documentElement;
        const GAP = 2;

        // Under the button when the screen has room there, else over it:
        // fixed to the viewport, the menu can no longer be scrolled into
        // view, so off the bottom edge would mean unreachable. A window too
        // short for either side gets it at the top, whole, over the button.
        const height = menuRef.offsetHeight;
        const fitsBelow = b.bottom + GAP + height <= root.clientHeight;
        const top = fitsBelow
          ? b.bottom + GAP
          : Math.max(b.top - GAP - height, 0);

        // Same left-or-right choice as below, bounded by the dialog's edge,
        // then kept on screen regardless: on a phone the button can sit
        // where the menu overruns the screen from either of its edges.
        const width = menuRef.offsetWidth;
        const fitsToTheRight = b.left + width <= (bound?.right ?? Infinity);
        const left = Math.max(
          Math.min(
            fitsToTheRight ? b.left : b.right - width,
            root.clientWidth - width
          ),
          0
        );

        menuRef.style.cssText = `position: fixed; top: ${top}px; left: ${left}px;`;

        // While an ancestor has a transform (on a phone, Obsidian 1.15.1
        // slides the dialog up into place with one), that ancestor rather
        // than the viewport is the containing block for position: fixed,
        // and the menu lands off by its offset. Measured and taken back.
        const placed = menuRef.getBoundingClientRect();
        const dx = placed.left - left;
        const dy = placed.top - top;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          menuRef.style.cssText = `position: fixed; top: ${top - dy}px; left: ${left - dx}px;`;
        }
        return;
      }

      let pos = `top: ${btnEl.offsetTop + btnEl.offsetHeight + 2}px;`;
      // Hang the menu from the button's left edge when it fits, else from its
      // right edge. Which one that is depends on where the button landed in
      // its row: the inputs wrap, so on a narrow (mobile) settings pane the
      // button can sit at either side.
      const parentWidth = btnEl.offsetParent.clientWidth;
      const fitsToTheRight =
        btnEl.offsetLeft + menuRef.offsetWidth <= parentWidth;
      if (fitsToTheRight) {
        pos += ` left: ${btnEl.offsetLeft}px;`;
      } else {
        pos += ` right: ${
          parentWidth - (btnEl.offsetLeft + btnEl.offsetWidth)
        }px;`;
      }
      menuRef.style.cssText = pos;
    };

    if (menuRef) {
      destroyEventHandlers();
      closeMenu();
      return;
    }

    createDiv('lc-menu', (menu) => {
      menuRef = menu;
      insertAfter.after(menuRef);

      // Obsidian 1.15.1 sets will-change: transform on a phone's dialogs,
      // inline. That makes the dialog the containing block for position:
      // fixed, so the menu's viewport coordinates were taken from the
      // dialog's corner instead: it landed in the dialog's scrolling
      // content, and taking focus scrolled the dialog away from its button.
      // Dropped while the menu is open, and put back when it closes.
      const dialogEl = inDialog ? btnEl.closest<HTMLElement>('.modal') : null;
      const willChange = dialogEl?.style.getPropertyValue('will-change');
      if (dialogEl && willChange) {
        dialogEl.style.removeProperty('will-change');
        restoreDialog = () =>
          dialogEl.style.setProperty('will-change', willChange);
      }

      calcMenuPos();

      // A dialog animates into place as it opens (1.15.1 slides a phone's
      // up from script; earlier versions animate it in CSS), and a tap can
      // open the menu before it gets there: placed from where the button
      // was mid-way, the menu would be left off its button, partly off the
      // screen, once the dialog stops. So the menu follows the button until
      // the button has kept still for a few frames, within a second or so.
      if (dialogEl) {
        const menu = menuRef;
        const STILL_FRAMES = 6;
        const MAX_FRAMES = 90;
        let last = '';
        let still = 0;
        let frames = 0;
        const follow = () => {
          if (menuRef !== menu) return;
          calcMenuPos();
          const r = btnEl.getBoundingClientRect();
          const at = `${r.left},${r.top},${r.width},${r.height}`;
          still = at === last ? still + 1 : 0;
          last = at;
          if (still < STILL_FRAMES && ++frames < MAX_FRAMES) {
            btnEl.win.requestAnimationFrame(follow);
          }
        };
        btnEl.win.requestAnimationFrame(follow);
      }

      // Obsidian registers a couple of thousand icons and the list shows
      // about fifty of them at a time, so an element is only built when its
      // icon comes into view -- building an SVG for each of them up front
      // stalled the picker for a noticeable moment every time it opened.
      // Built elements are kept for the life of the menu so a search that
      // brings one back does not build it twice.
      const iconEls: Record<string, HTMLDivElement> = {};
      const iconEl = (icon: string) =>
        (iconEls[icon] ??= createDiv(
          {
            cls: 'clickable-icon',
            attr: {
              'data-icon': icon,
            },
          },
          (item) => {
            setIcon(item, icon);
            // The id, not a prettier form of it: it is what search matches
            // on and what the callout stores, so what you read is what you
            // would type. Shown at once -- the picker is a wall of small
            // glyphs, and a hover is a question about one of them. A delay
            // of 1 rather than 0: Obsidian treats 0 as "not set" and falls
            // back to its default second of hover.
            setTooltip(item, icon, { delay: 1 });
            item.onClickEvent(() => {
              onSelect(icon);
              destroyEventHandlers();
              closeMenu();
            });
          }
        ));

      let searchInput: HTMLInputElement;

      // The icons still to be added to the list, in display order.
      let pending: string[] = [];

      const showMore = () => {
        pending
          .splice(0, ICON_PAGE_SIZE)
          .forEach((icon) => iconList.append(iconEl(icon)));
      };

      // Keep adding pages until the list can scroll, or runs out: a
      // handful of hits from a search, or a wide list on a large screen, may
      // not fill the box, and then there is no scroll to ask for more.
      const fill = () => {
        while (
          pending.length &&
          iconList.scrollHeight <= iconList.clientHeight
        ) {
          showMore();
        }
      };

      const showIcons = (icons: string[]) => {
        iconList.empty();
        iconList.scrollTop = 0;
        pending = icons.slice();
        showMore();
        fill();
      };

      menu.createDiv('lc-menu-search', (el) => {
        el.createEl(
          'input',
          {
            attr: {
              type: 'text',
              placeholder: 'Search...',
            },
          },
          (input) => {
            searchInput = input;
            window.setTimeout(() => {
              input.focus();
            });
            const handler = debounce(
              () => showIcons(searchIcons(input.value)),
              250,
              true
            );
            input.addEventListener('input', handler);
          }
        );
      });

      const iconList = menu.createDiv('lc-menu-icons');

      iconList.addEventListener('scroll', () => {
        const { scrollTop, clientHeight, scrollHeight } = iconList;
        // Within a screen of the end: add the next page before it is reached.
        if (scrollHeight - scrollTop - clientHeight < clientHeight) {
          showMore();
        }
      });

      showIcons(allIconIds());

      // The vault's own icons are only read once a picker asks for them, and
      // a folder of thousands takes a while, so the picker opens on what is
      // registered and takes the rest in when they land, keeping its place.
      void loadAllIcons().then((added) => {
        if (!added || menuRef !== menu) return;

        const top = iconList.scrollTop;
        showIcons(searchIcons(searchInput.value));
        while (
          pending.length &&
          iconList.scrollHeight < top + iconList.clientHeight
        ) {
          showMore();
        }
        iconList.scrollTop = top;
      });
    });

    btnEl.win.setTimeout(() => {
      btnEl.win.addEventListener('click', clickOutside);
    }, 10);
  };
}

function parseRgb(color: string) {
  const [r, g, b] = color.split(',').map((v) => parseInt(v.trim(), 10));
  return { r, g, b };
}

function formatRgb({ r, g, b }: { r: number; g: number; b: number }) {
  return `${r}, ${g}, ${b}`;
}

/**
 * A color picker wrapped so it can be labeled, found and removed as a unit:
 * ColorComponent does not expose its input element.
 */
function colorPicker(
  container: HTMLElement,
  cls: string,
  label: string,
  color: string,
  onPick: (color: string) => void
) {
  const wrapper = container.createSpan({ cls });
  const picker = new ColorComponent(wrapper)
    .setValueRgb(parseRgb(color))
    .onChange(() => onPick(formatRgb(picker.getValueRgb())));
  wrapper.querySelector('input')?.setAttribute('aria-label', label);
  return wrapper;
}

/**
 * The picker for a callout's color. Edits `callout` in place and calls
 * `onChange` after each pick.
 */
function buildColorPicker(
  container: HTMLElement,
  callout: Callout,
  onChange: () => void
) {
  colorPicker(container, 'lc-color', 'Color', callout.color, (color) => {
    callout.color = color;
    onChange();
  });
}

function rgbToHex(color: string) {
  const { r, g, b } = parseRgb(color);
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

function hexToRgb(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return formatRgb({ r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 });
}

/**
 * The marker color each callout last had, so its marker color toggle can
 * bring it back after a switch to the callout's color, which drops it from
 * the settings. Kept the way `rememberedIcons` is, for the same reasons.
 */
const rememberedMarkerColors = new WeakMap<Callout, string>();

/**
 * The marker color toggle of a callout: one control of two segments, styled
 * like the marker toggle beside it. The first leaves the marker on the
 * callout's color; the second gives it a color of its own and is the color
 * picker for it.
 *
 * The custom segment is an `<input type="color">` drawn as a swatch, so a
 * click on it both switches to custom and opens the picker. The switch
 * stores a color straight away (the remembered one, or the callout's own,
 * so the preview does not change until a color is picked), which keeps the
 * toggle on custom when the tab is reopened even if none ever is. Switching
 * back keeps the custom color for the session, and the segment shows it, so
 * the next click starts from it. With none to show, the segment shows a
 * palette glyph instead.
 *
 * Edits `callout` in place and calls `onChange` after each change. Returns
 * what redraws the toggle, for when the callout's color changes.
 */
function buildMarkerColorControls(
  container: HTMLElement,
  callout: Callout,
  onChange: () => void
): () => void {
  if (callout.markerColor) {
    rememberedMarkerColors.set(callout, callout.markerColor);
  }

  const group = container.createDiv({
    cls: 'lc-marker-color-mode',
    attr: { role: 'group', 'aria-label': 'Marker color' },
  });

  const defaultBtn = group.createEl('button', {
    cls: 'lc-marker-segment lc-marker-color-default',
  });
  setIcon(defaultBtn, 'link-2');
  const defaultLabel = "Marker uses the callout's color";
  setTooltip(defaultBtn, defaultLabel);
  defaultBtn.setAttribute('aria-label', defaultLabel);

  // `lc-marker-color` wraps the input as the old picker's span did, which
  // is what the README capture opens.
  const customSeg = group.createSpan({
    cls: 'lc-marker-segment lc-marker-color',
  });
  const input = customSeg.createEl('input', { type: 'color' });
  const placeholder = customSeg.createSpan({
    cls: 'lc-marker-color-placeholder',
  });
  setIcon(placeholder, 'palette');

  const render = () => {
    const custom = !!callout.markerColor;
    const shown = callout.markerColor ?? rememberedMarkerColors.get(callout);
    group.setAttribute('style', calloutColorStyle(callout));

    input.value = rgbToHex(shown ?? callout.color);
    customSeg.toggleClass('is-unset', !shown);

    const customLabel = custom
      ? 'Change the marker color'
      : 'Give the marker its own color';
    setTooltip(input, customLabel);
    input.setAttribute('aria-label', customLabel);

    defaultBtn.toggleClass('is-active', !custom);
    defaultBtn.setAttribute('aria-pressed', String(!custom));
    customSeg.toggleClass('is-active', custom);
    // `aria-pressed` is a button state, which a color input can't take, so
    // the choice is described instead.
    input.setAttribute(
      'aria-description',
      custom ? 'Marker has its own color' : "Marker uses the callout's color"
    );
  };

  const commit = () => {
    render();
    onChange();
  };

  defaultBtn.addEventListener('click', (e) => {
    e.preventDefault();
    if (!callout.markerColor) return;
    rememberedMarkerColors.set(callout, callout.markerColor);
    delete callout.markerColor;
    commit();
  });

  // Not prevented, so the picker still opens, from the value set here.
  input.addEventListener('click', () => {
    if (callout.markerColor) return;
    callout.markerColor = rememberedMarkerColors.get(callout) ?? callout.color;
    commit();
  });

  input.addEventListener('change', () => {
    callout.markerColor = hexToRgb(input.value);
    rememberedMarkerColors.set(callout, callout.markerColor);
    commit();
  });

  render();
  return render;
}

/**
 * The longest character the marker toggle shows as itself. Anything longer,
 * such as a tag callout's `#meeting`, would widen the toggle past the icons
 * beside it, so it gets a stand-in glyph instead: the character input next
 * to it already shows the whole thing.
 */
const MAX_TOGGLE_CHAR_LENGTH = 2;

/**
 * The icon each callout last had, so its marker toggle can bring it back
 * after a switch to the character, which drops the icon from the settings.
 * Outside the toggle, so it outlasts the row being rebuilt (an add, delete
 * or reorder redraws every row); keyed by the callout object, which those
 * keep, and weakly, so a deleted callout's entry goes with it.
 */
const rememberedIcons = new WeakMap<Callout, string>();

/**
 * The marker toggle of a callout (#74): one control of three segments for
 * what its marker shows, the character, an icon, or nothing. Each segment
 * shows what it would draw, and the chosen one takes the callout's colors,
 * so the toggle reads as a small copy of the preview above it. Icon-sized,
 * so on a phone it shares the row's second line with the marker color
 * toggle and the list's buttons, and the row stays two lines.
 *
 * The icon segment opens the icon picker, unless there is an icon to bring
 * back: switching to the character or to nothing keeps the icon for the
 * session, and hiding keeps it saved too (see `Callout.hideMarker`), so one
 * click restores it. While the icon is showing, the segment opens the picker
 * to change it.
 *
 * Edits `callout` in place and calls `onChange` after each change. Returns
 * what redraws the toggle, for when the character or colors change.
 */
function buildMarkerControls(
  container: HTMLElement,
  plugin: ListCalloutsPlugin,
  callout: Callout,
  onChange: () => void
): () => void {
  // Not saved: a callout showing its character has no icon in data.json,
  // which keeps the file meaning the same thing to List Callouts.
  if (callout.icon) rememberedIcons.set(callout, callout.icon);
  const lastIcon = () => rememberedIcons.get(callout);

  const group = container.createDiv({
    cls: 'lc-marker-mode',
    attr: { role: 'group', 'aria-label': 'Marker' },
  });

  const segment = (cls: string) =>
    group.createEl('button', { cls: `lc-marker-segment ${cls}` });
  const charBtn = segment('lc-marker-char');
  const iconBtn = segment('lc-marker-icon');
  const noneBtn = segment('lc-marker-none');
  setIcon(noneBtn, 'ban');
  setTooltip(noneBtn, 'No marker');
  noneBtn.setAttribute('aria-label', 'No marker');

  const render = () => {
    const mode = markerMode(callout);
    group.setAttribute('style', calloutColorStyle(callout));

    charBtn.empty();
    const char = callout.char;
    if (char && char.length <= MAX_TOGGLE_CHAR_LENGTH) {
      charBtn.setText(char);
    } else {
      setIcon(charBtn, 'type');
    }
    setTooltip(charBtn, 'Show the character');
    charBtn.setAttribute('aria-label', 'Show the character');

    iconBtn.empty();
    const icon = callout.icon ?? lastIcon();
    setIcon(iconBtn, icon ?? 'smile-plus');
    const iconLabel =
      mode === 'icon' ? 'Change icon' : icon ? 'Show the icon' : 'Set icon';
    setTooltip(iconBtn, iconLabel);
    iconBtn.setAttribute('aria-label', iconLabel);

    for (const [btn, value] of [
      [charBtn, 'char'],
      [iconBtn, 'icon'],
      [noneBtn, 'none'],
    ] as const) {
      btn.toggleClass('is-active', mode === value);
      btn.setAttribute('aria-pressed', String(mode === value));
    }
  };

  const commit = () => {
    render();
    onChange();
  };

  const toggleMenu = attachIconMenu(
    iconBtn,
    group,
    () => plugin.loadAllIcons(),
    (icon) => {
      callout.icon = icon;
      rememberedIcons.set(callout, icon);
      delete callout.hideMarker;
      commit();
    }
  );

  charBtn.addEventListener('click', (e) => {
    e.preventDefault();
    if (markerMode(callout) === 'char') return;
    delete callout.icon;
    delete callout.hideMarker;
    commit();
  });

  iconBtn.addEventListener('click', (e) => {
    e.preventDefault();
    const icon = callout.icon ?? lastIcon();
    if (markerMode(callout) !== 'icon' && icon) {
      callout.icon = icon;
      delete callout.hideMarker;
      commit();
    } else {
      toggleMenu();
    }
  });

  noneBtn.addEventListener('click', (e) => {
    e.preventDefault();
    if (markerMode(callout) === 'none') return;
    if (!callout.icon && lastIcon()) callout.icon = lastIcon();
    callout.hideMarker = true;
    commit();
  });

  render();
  return render;
}

/**
 * Fill `containerEl` with one callout's preview and controls, rendered into
 * the control element of a declarative `list` setting definition.
 */
export function buildCalloutRow(
  containerEl: HTMLElement,
  plugin: ListCalloutsPlugin,
  index: number,
  callout: Callout
) {
  const calloutContainer = containerEl.createDiv({
    cls: 'lc-callout-container',
  });

  buildSettingCallout(calloutContainer, callout);

  // On a phone the list's delete and drag buttons, which Obsidian appends to
  // the control column after this, share a line with the marker controls (see
  // styles.css), so there the controls go straight into the column rather
  // than into a container of their own that would keep the buttons out.
  let inputContainer = containerEl;
  if (Platform.isPhone) {
    containerEl.addClass('lc-input-container');
  } else {
    inputContainer = containerEl.createDiv({ cls: 'lc-input-container' });
  }

  let redrawMarkerControls = () => {};
  const redrawPreview = () => {
    buildSettingCallout(calloutContainer, plugin.settings[index]);
    redrawMarkerControls();
  };
  const onChange = () => {
    void plugin.saveSettings();
    redrawPreview();
  };

  // Left to right: the callout's color on its own, then everything about
  // the marker (its character, icon and color), then the list's own delete
  // and drag buttons.
  buildColorPicker(inputContainer, plugin.settings[index], onChange);

  // Character input
  new TextComponent(inputContainer).setValue(callout.char).onChange((value) => {
    if (!value) return;

    plugin.settings[index].char = value;
    void plugin.saveSettings();

    redrawPreview();
  });

  // On a phone the marker toggles start the row's second line, with the
  // list's delete and drag buttons after them (see styles.css).
  if (Platform.isPhone) inputContainer.createDiv({ cls: 'lc-line-break' });
  const redrawMarkerToggle = buildMarkerControls(
    inputContainer,
    plugin,
    plugin.settings[index],
    onChange
  );
  const redrawMarkerColor = buildMarkerColorControls(
    inputContainer,
    plugin.settings[index],
    onChange
  );
  redrawMarkerControls = () => {
    redrawMarkerToggle();
    redrawMarkerColor();
  };
}

/**
 * Collects the character, icon and color for a new custom callout.
 */
export class NewCalloutModal extends Modal {
  private callout: Callout = {
    char: '',
    color: NEW_CALLOUT_COLOR,
    custom: true,
  };

  constructor(
    private plugin: ListCalloutsPlugin,
    private onSubmit: (callout: Callout) => void
  ) {
    super(plugin.app);
  }

  onOpen(): void {
    // Modal.setTitle() postdates our minAppVersion; titleEl does not.
    this.titleEl.setText('Add callout');

    const previewEl = this.contentEl.createDiv({
      cls: 'lc-callout-container',
    });

    const inputContainer = this.contentEl.createDiv({
      cls: 'lc-input-container',
    });

    // The same order as a row in the settings tab: the callout's color, then
    // everything about the marker.
    buildColorPicker(inputContainer, this.callout, () => redraw());

    const char = new TextComponent(inputContainer)
      .setPlaceholder('...')
      .onChange((value) => {
        this.callout.char = value;
        redraw();
      });

    const redrawMarkerToggle = buildMarkerControls(
      inputContainer,
      this.plugin,
      this.callout,
      () => redraw()
    );
    const redrawMarkerColor = buildMarkerColorControls(
      inputContainer,
      this.callout,
      () => redraw()
    );
    const redrawMarkerControls = () => {
      redrawMarkerToggle();
      redrawMarkerColor();
    };

    const errorEl = this.contentEl.createDiv({ cls: 'lc-error' });

    let submit: ButtonComponent;

    new Setting(this.contentEl)
      .setClass('lc-modal-buttons')
      .addButton((btn) =>
        btn.setButtonText('Cancel').onClick(() => this.close())
      )
      .addButton((btn) => {
        submit = btn
          .setButtonText('Add')
          .setCta()
          .onClick(() => {
            this.close();
            this.onSubmit(this.callout);
          });
      });

    const redraw = () => {
      buildSettingCallout(previewEl, this.callout);
      redrawMarkerControls();

      const value = char.getValue();
      const conflict = this.plugin.settings.some((c) => c.char === value);

      errorEl.setText(
        value && conflict
          ? `"${value}" is already used by another callout.`
          : ''
      );

      submit.setDisabled(!value || conflict);
    };

    redraw();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

const RESET_DESC =
  "Replace ALL your callouts with the default items. Any callouts you've added (including any changes to the default) will be lost.";

/**
 * Resetting throws away every callout the user has configured, so confirm
 * first and say plainly that it does not come back.
 */
export class ConfirmResetModal extends Modal {
  constructor(
    app: App,
    private onConfirm: () => void
  ) {
    super(app);
  }

  onOpen(): void {
    // Modal.setTitle() postdates our minAppVersion; titleEl does not.
    this.titleEl.setText('Reset to defaults');

    this.contentEl.createEl('p', {
      text: `${RESET_DESC} This is permanent and can't be undone.`,
    });

    new Setting(this.contentEl)
      .addButton((btn) =>
        btn.setButtonText('Cancel').onClick(() => this.close())
      )
      .addButton((btn) =>
        btn
          .setButtonText('Reset')
          .setDestructive()
          .onClick(() => {
            this.close();
            this.onConfirm();
          })
      );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class ListCalloutSettingTab extends PluginSettingTab {
  plugin: ListCalloutsPlugin;

  constructor(plugin: ListCalloutsPlugin) {
    super(plugin.app, plugin);
    this.plugin = plugin;
  }

  private styleSettingsDesc(): DocumentFragment {
    return createFragment((f) => {
      f.appendText(
        'See the Style Settings plugin for additional configuration options.'
      );
      f.append(createEl('br'));
      f.append(
        createEl('strong', {
          text: 'Note:',
        })
      );
      f.appendText(
        ' using +, *, -, >, or # as the callout character can disrupt reading mode, unless the character is a whole tag and tag callouts are on.'
      );
    });
  }

  private tagCalloutsDesc(): DocumentFragment {
    // Tags, not UI text, so held apart from the sentence-case check.
    const tag = '#meeting';
    const nested = `${tag}/standup`;
    return createFragment((f) => {
      f.appendText('A callout whose character is a tag, such as ');
      f.append(createEl('code', { text: tag }));
      f.appendText(
        ', colors any list item with that tag anywhere on its first line. '
      );
      f.append(createEl('code', { text: nested }));
      f.appendText(' takes the ');
      f.append(createEl('code', { text: tag }));
      f.appendText(
        ' callout unless it has one of its own. If the callout has an icon, the icon replaces the tag.'
      );
    });
  }

  private calloutManagerImportDesc(): DocumentFragment {
    // Markdown, not UI text, so held apart from the sentence-case check.
    const block = '[!definition]';
    const tag = '#definition';
    return createFragment((f) => {
      f.appendText(
        `Add a tag callout for each callout ${CALLOUT_MANAGER_NAME} knows, so `
      );
      f.append(createEl('code', { text: tag }));
      f.appendText(' colors a list item the way ');
      f.append(createEl('code', { text: block }));
      f.appendText(
        " styles a callout block. Obsidian's built-in callouts and the ones you already have are left out."
      );
    });
  }

  private highlightsDesc(): DocumentFragment {
    return createFragment((f) => {
      f.appendText(
        'Color inline highlights that start with a callout character. '
      );
      f.append(createEl('code', { text: '==& text==' }));
      f.appendText(' becomes a highlight in the ');
      f.append(createEl('code', { text: '&' }));
      f.appendText(" callout's color, with its icon in front if one is set.");
    });
  }

  private requireSpaceDesc(): DocumentFragment {
    return createFragment((f) => {
      f.appendText('When toggled on, only ');
      f.append(createEl('code', { text: '==& text==' }));
      f.appendText(
        ' is a callout, matching how list callouts work. When off, '
      );
      f.append(createEl('code', { text: '==&text==' }));
      f.appendText(
        ' works too and a space after the character becomes optional.'
      );
    });
  }

  private hideBulletsDesc(): DocumentFragment {
    return createFragment((f) => {
      f.appendText(
        'Show only the callout marker on a callout line, without the bullet or number in front of it. '
      );
      f.appendText(
        'A checkbox stays, since it can be clicked. Plain list items keep their bullets, as do items colored by a tag callout.'
      );
    });
  }

  private colorNestedItemsDesc(): DocumentFragment {
    return createFragment((f) => {
      f.appendText(
        "Items nested under a callout take the callout's color, all the way down. "
      );
      f.appendText(
        'A nested item that starts a callout of its own colors the items under it instead.'
      );
    });
  }

  // The default implementations read and write `plugin.settings[key]`, which
  // here is the callout array; the toggles live on `plugin.highlights` and,
  // for the bullets, nested items and tags, straight on the plugin.
  getControlValue(key: string): unknown {
    if (key === 'hideBullets') return this.plugin.hideBullets;
    if (key === 'colorNestedItems') return this.plugin.colorNestedItems;
    if (key === 'tagCallouts') return this.plugin.tagCallouts;
    return this.plugin.highlights[key as keyof HighlightSettings];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === 'hideBullets') {
      this.plugin.hideBullets = value as boolean;
    } else if (key === 'colorNestedItems') {
      this.plugin.colorNestedItems = value as boolean;
    } else if (key === 'tagCallouts') {
      this.plugin.tagCallouts = value as boolean;
    } else {
      this.plugin.highlights[key as keyof HighlightSettings] = value as boolean;
    }
    await this.plugin.saveSettings();
  }

  private async runImport(): Promise<void> {
    try {
      const count = await this.plugin.importLegacySettings();
      new Notice(
        `Imported ${count} callout${count === 1 ? '' : 's'} from ${LEGACY_PLUGIN_NAME}.`
      );
      this.refresh();
    } catch (e) {
      new Notice(`Import failed. ${(e as Error).message}`);
    }
  }

  private async startCalloutManagerImport(): Promise<void> {
    let plan: CalloutManagerImport;
    try {
      plan = await readCalloutManager(this.plugin.app, this.plugin.settings);
    } catch (e) {
      new Notice(`Import failed. ${(e as Error).message}`);
      return;
    }

    if (plan.added.length === 0) {
      new Notice(
        `Nothing to import. Every callout from ${CALLOUT_MANAGER_NAME} is already here or can't be a tag.`
      );
      return;
    }

    new ConfirmCalloutManagerImportModal(
      this.plugin.app,
      plan,
      this.plugin.tagCallouts,
      () => {
        this.plugin.settings.push(...plan.added);
        void this.plugin.saveSettings();
        this.refresh();
        const count = plan.added.length;
        new Notice(
          `Imported ${count} callout${count === 1 ? '' : 's'} from ${CALLOUT_MANAGER_NAME}.`
        );
      }
    ).open();
  }

  private deleteCallout(index: number): void {
    this.plugin.settings.splice(index, 1);
    void this.plugin.saveSettings();
    this.refresh();
  }

  private reorderCallout(oldIndex: number, newIndex: number): void {
    const settings = this.plugin.settings;
    const [moved] = settings.splice(oldIndex, 1);
    settings.splice(newIndex, 0, moved);
    void this.plugin.saveSettings();
    this.refresh();
  }

  private async runReset(): Promise<void> {
    await this.plugin.resetSettings();
    this.refresh();
  }

  private addCallout(callout: Callout): void {
    this.plugin.settings.push(callout);
    void this.plugin.saveSettings();
    this.refresh();
  }

  /**
   * Re-read the settings into the tab. Obsidian caches the definitions
   * returned by getSettingDefinitions(), so anything that changes the
   * callouts structurally has to ask for a refresh.
   */
  refresh(): void {
    this.update();
  }

  private calloutDefinition(
    callout: Callout,
    index: number
  ): SettingDefinitionRender {
    return {
      // Not worth showing: every row's own name would start with the same
      // "Callout " prefix, and the character itself already appears in the
      // row's own preview and character input right below.
      name: '',
      aliases: callout.icon ? [callout.icon] : undefined,
      render: (setting: Setting) => {
        setting.settingEl.addClass('lc-setting');
        buildCalloutRow(setting.controlEl, this.plugin, index, callout);
      },
    };
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const settings = this.plugin.settings;
    const definitions: SettingDefinitionItem[] = [];

    definitions.push({
      name: `Import from ${LEGACY_PLUGIN_NAME}`,
      desc: `Settings from ${LEGACY_PLUGIN_NAME} (legacy plugin) were found in your vault and can be imported. This will replace this plugin's currently configured callouts permanently.`,
      // Obsidian evaluates this on every render of the tab, and doesn't call
      // getSettingDefinitions() again once it has cached them, so this is the
      // one hook that runs each time the tab opens. That makes it the place
      // to look for the legacy file again -- the other plugin may have saved
      // its settings since we loaded. The check is async and this isn't, so
      // the row paints from the last answer and is toggled if that changed.
      visible: () => {
        void this.plugin.recheckLegacyData().then((changed) => {
          if (changed) this.refreshDomState();
        });
        return this.plugin.legacyDataAvailable;
      },
      render: (setting: Setting) => {
        setting.addButton((btn) =>
          btn
            .setButtonText('Import')
            .setCta()
            .onClick(() => {
              new ConfirmImportModal(this.plugin.app, () => {
                void this.runImport();
              }).open();
            })
        );
      },
    });

    definitions.push({
      name: `Import from ${CALLOUT_MANAGER_NAME}`,
      desc: this.calloutManagerImportDesc(),
      // Asked on every render of the tab, like the row above, so the row
      // follows Callout Manager being turned on or off. The check is a
      // lookup, so it needs no cached answer.
      visible: () => calloutManagerAvailable(this.plugin.app),
      render: (setting: Setting) => {
        setting.addButton((btn) =>
          btn
            .setButtonText('Import')
            .onClick(() => void this.startCalloutManagerImport())
        );
      },
    });

    definitions.push(
      {
        // Top level rather than under Callouts: it changes what counts as a
        // callout at all, where the Callouts group tunes how one looks.
        name: 'Tag callouts',
        desc: this.tagCalloutsDesc(),
        control: {
          type: 'toggle',
          key: 'tagCallouts',
          defaultValue: DEFAULT_TAG_CALLOUTS,
        },
      },
      {
        type: 'group',
        heading: 'Highlights',
        items: [
          {
            name: 'Highlight callouts',
            desc: this.highlightsDesc(),
            control: { type: 'toggle', key: 'enabled', defaultValue: true },
          },
          {
            name: 'Require a space after the character',
            desc: this.requireSpaceDesc(),
            control: {
              type: 'toggle',
              key: 'requireSpace',
              defaultValue: true,
            },
          },
        ],
      },
      {
        // The list below can hold only its rows, so the aside about the
        // callouts' padding, intensity and unsafe characters lives in a group
        // of its own that carries the heading -- and the add button, which
        // would otherwise sit on an empty header row of the headingless list.
        type: 'group',
        heading: 'Callouts',
        extraButtons: [
          (btn: ExtraButtonComponent) =>
            btn
              .setIcon('plus')
              .setTooltip('Add callout')
              .onClick(() => {
                new NewCalloutModal(this.plugin, (callout) =>
                  this.addCallout(callout)
                ).open();
              }),
        ],
        items: [
          {
            // The row previews below carry a bullet of their own, hidden by
            // the same stylesheet rule as the editor's, so they follow this
            // toggle as it flips.
            name: 'Hide bullets and numbers',
            desc: this.hideBulletsDesc(),
            control: {
              type: 'toggle',
              key: 'hideBullets',
              defaultValue: DEFAULT_HIDE_BULLETS,
            },
          },
          {
            name: 'Color nested items',
            desc: this.colorNestedItemsDesc(),
            control: {
              type: 'toggle',
              key: 'colorNestedItems',
              defaultValue: DEFAULT_COLOR_NESTED_ITEMS,
            },
          },
          {
            name: 'Style settings',
            desc: this.styleSettingsDesc(),
          },
        ],
      },
      {
        // One list rather than a built-in group and a custom one: every
        // callout can now be deleted and reordered, and the order is what the
        // next/previous commands step through, so a custom callout has to be
        // able to sit between two built-ins.
        type: 'list',
        emptyState:
          'No callouts. Reset to defaults to bring the built-in ones back.',
        items: settings.map((callout, i) => this.calloutDefinition(callout, i)),
        onDelete: (index: number) => this.deleteCallout(index),
        onReorder: (oldIndex: number, newIndex: number) =>
          this.reorderCallout(oldIndex, newIndex),
      },
      {
        name: 'Reset to defaults',
        desc: RESET_DESC,
        // A real button, styled as the destructive step it is, rather than
        // the link-like row an `action` definition renders as.
        render: (setting: Setting) => {
          setting.addButton((btn) =>
            btn
              .setButtonText('Reset')
              .setDestructive()
              .onClick(() => {
                new ConfirmResetModal(this.plugin.app, () => {
                  void this.runReset();
                }).open();
              })
          );
        },
      }
    );

    return definitions;
  }
}

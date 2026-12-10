import { useEffect } from 'react';
import {
  findVisibleDxSearchPanelInput,
  focusSearchInput,
  isDevExtremeSearchPanelInput,
  isTypingEditableTarget,
  readSearchCaret,
  type SearchCaret,
} from '../lib/erpGridSearchFocus';

/**
 * Keep DevExtreme toolbar SearchPanel focus + caret across grid remount/filter
 * (T301205 / T1160219 / #2019). Does not steal focus after intentional blur.
 */
export function useErpDxSearchPanelFocusHold() {
  useEffect(() => {
    let hold = false;
    let intentionalLeave = false;
    let caret: SearchCaret = { start: 0, end: 0 };
    let restoreTimer: number | null = null;
    let attempts = 0;

    const clearRestore = () => {
      if (restoreTimer != null) {
        window.clearTimeout(restoreTimer);
        restoreTimer = null;
      }
      attempts = 0;
    };

    const remember = (input: HTMLInputElement) => {
      caret = readSearchCaret(input);
    };

    const scheduleRestore = () => {
      if (!hold || intentionalLeave) return;
      clearRestore();
      const tick = () => {
        if (!hold || intentionalLeave) {
          clearRestore();
          return;
        }
        const input = findVisibleDxSearchPanelInput();
        if (!input) {
          if (attempts++ < 40) {
            restoreTimer = window.setTimeout(tick, 16);
          }
          return;
        }

        const active = document.activeElement as HTMLElement | null;
        if (active === input) {
          remember(input);
          clearRestore();
          return;
        }

        // User already moved to another real control — drop hold (don't steal).
        if (
          active &&
          active !== document.body &&
          !isDevExtremeSearchPanelInput(active) &&
          (isTypingEditableTarget(active) ||
            !!active.closest('button, a, [role="button"], .dx-button, .dx-menu-item'))
        ) {
          hold = false;
          intentionalLeave = true;
          clearRestore();
          return;
        }

        focusSearchInput(input, caret);
        clearRestore();
      };
      restoreTimer = window.setTimeout(tick, 0);
    };

    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (!isDevExtremeSearchPanelInput(t) || !(t instanceof HTMLInputElement)) return;
      hold = true;
      intentionalLeave = false;
      remember(t);
    };

    const onFocusOut = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (!isDevExtremeSearchPanelInput(t) || !(t instanceof HTMLInputElement)) return;
      remember(t);
      const next = e.relatedTarget as Node | null;
      if (next && !isDevExtremeSearchPanelInput(next as Element)) {
        intentionalLeave = true;
        hold = false;
        clearRestore();
        return;
      }
      // relatedTarget null is common when SearchPanel input is destroyed on remount.
      if (!next) scheduleRestore();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (!hold) return;
      const t = e.target as Element | null;
      if (!t) return;
      if (isDevExtremeSearchPanelInput(t) || t.closest?.('.dx-datagrid-search-panel')) return;
      intentionalLeave = true;
      hold = false;
      clearRestore();
    };

    const onSelectionChange = () => {
      const active = document.activeElement;
      if (active instanceof HTMLInputElement && isDevExtremeSearchPanelInput(active)) {
        remember(active);
      }
    };

    const onInput = (e: Event) => {
      const t = e.target;
      if (t instanceof HTMLInputElement && isDevExtremeSearchPanelInput(t)) {
        hold = true;
        intentionalLeave = false;
        remember(t);
      }
    };

    const mo = new MutationObserver(() => {
      if (!hold || intentionalLeave) return;
      const active = document.activeElement;
      if (isDevExtremeSearchPanelInput(active)) {
        if (active instanceof HTMLInputElement) remember(active);
        return;
      }
      scheduleRestore();
    });
    mo.observe(document.body, { childList: true, subtree: true });

    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('input', onInput, true);

    return () => {
      clearRestore();
      mo.disconnect();
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('selectionchange', onSelectionChange);
      document.removeEventListener('input', onInput, true);
    };
  }, []);
}

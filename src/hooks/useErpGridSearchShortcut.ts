import { useEffect } from 'react';
import {
  focusErpGridPageSearch,
  isDevExtremeSearchPanelInput,
  isErpPageSearchInput,
  isTypingEditableTarget,
} from '../lib/erpGridSearchFocus';

/**
 * Global `/` → focus the active page/grid search bar.
 * Skips when typing in form line cells, filter editors, or other inputs
 * (except when already in the page/DX search field — then `/` types normally).
 */
export function useErpGridSearchShortcut() {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.isComposing) return;

      const target = event.target as HTMLElement | null;
      if (isErpPageSearchInput(target) || isDevExtremeSearchPanelInput(target)) return;
      if (isTypingEditableTarget(target)) return;

      if (focusErpGridPageSearch()) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);
}

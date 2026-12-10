import { useEffect } from 'react';
import {
  focusErpGridPageSearch,
  isDevExtremeSearchPanelInput,
  isTypingEditableTarget,
} from '../lib/erpGridSearchFocus';

/**
 * Global `/` → focus the active page's DevExtreme toolbar SearchPanel.
 * Skips when typing in form line cells, filter editors, or other inputs
 * (except when already in the SearchPanel — then `/` types normally).
 */
export function useErpGridSearchShortcut() {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.isComposing) return;

      const target = event.target as HTMLElement | null;
      if (isDevExtremeSearchPanelInput(target)) return;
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

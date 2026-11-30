export type AtlasConfirmOptions = {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  /** Style confirm as destructive (delete). */
  danger?: boolean;
};

let openResolve: ((ok: boolean) => void) | null = null;
let rootEl: HTMLDivElement | null = null;

function ensureRoot(): HTMLDivElement {
  if (rootEl && document.body.contains(rootEl)) return rootEl;
  rootEl = document.createElement('div');
  rootEl.id = 'atlas-confirm-root';
  document.body.appendChild(rootEl);
  return rootEl;
}

function close(ok: boolean) {
  const resolve = openResolve;
  openResolve = null;
  if (rootEl) rootEl.innerHTML = '';
  resolve?.(ok);
}

function onKey(ev: KeyboardEvent) {
  if (!openResolve) return;
  if (ev.key === 'Escape') {
    ev.preventDefault();
    ev.stopPropagation();
    document.removeEventListener('keydown', onKey, true);
    close(false);
  } else if (ev.key === 'Enter') {
    ev.preventDefault();
    ev.stopPropagation();
    document.removeEventListener('keydown', onKey, true);
    close(true);
  }
}

/** In-app modal confirm (replaces window.confirm). Resolves true on confirm. */
export function showAtlasConfirm(opts: AtlasConfirmOptions): Promise<boolean> {
  if (openResolve) close(false);

  return new Promise<boolean>((resolve) => {
    openResolve = resolve;
    const root = ensureRoot();
    const title = opts.title || 'Confirm';
    const confirmText = opts.confirmText || 'OK';
    const cancelText = opts.cancelText || 'Cancel';
    const danger = opts.danger !== false;

    root.innerHTML = `
      <div class="atlas-confirm-overlay" data-atlas-confirm role="presentation">
        <div class="atlas-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="atlas-confirm-title" aria-describedby="atlas-confirm-msg">
          <div class="atlas-confirm-title" id="atlas-confirm-title">${escapeHtml(title)}</div>
          <div class="atlas-confirm-message" id="atlas-confirm-msg">${escapeHtml(opts.message)}</div>
          <div class="atlas-confirm-actions">
            <button type="button" class="atlas-confirm-btn atlas-confirm-cancel" data-action="cancel">${escapeHtml(cancelText)}</button>
            <button type="button" class="atlas-confirm-btn atlas-confirm-ok${danger ? ' atlas-confirm-danger' : ''}" data-action="ok" autofocus>${escapeHtml(confirmText)}</button>
          </div>
        </div>
      </div>
    `;

    const overlay = root.querySelector('.atlas-confirm-overlay');
    overlay?.addEventListener('click', (ev) => {
      if (ev.target === overlay) {
        document.removeEventListener('keydown', onKey, true);
        close(false);
      }
    });
    root.querySelector('[data-action="cancel"]')?.addEventListener('click', () => {
      document.removeEventListener('keydown', onKey, true);
      close(false);
    });
    root.querySelector('[data-action="ok"]')?.addEventListener('click', () => {
      document.removeEventListener('keydown', onKey, true);
      close(true);
    });

    document.addEventListener('keydown', onKey, true);
    queueMicrotask(() => {
      (root.querySelector('[data-action="ok"]') as HTMLButtonElement | null)?.focus();
    });
  });
}

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

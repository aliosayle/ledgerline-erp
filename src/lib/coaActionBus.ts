export type CoaAction = 'new' | 'edit' | 'delete';

const EVENT = 'atlas-coa-action';

export function requestCoaAction(action: CoaAction) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { action } }));
}

export function subscribeCoaAction(handler: (action: CoaAction) => void) {
  const onEvent = (e: Event) => {
    const action = (e as CustomEvent<{ action?: CoaAction }>).detail?.action;
    if (action === 'new' || action === 'edit' || action === 'delete') handler(action);
  };
  window.addEventListener(EVENT, onEvent);
  return () => window.removeEventListener(EVENT, onEvent);
}

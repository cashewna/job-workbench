import { createEffect, onCleanup } from 'solid-js';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export interface UseDialogFocusOptions {
  initialFocus?: () => HTMLElement | undefined;
  onEscape?: () => void;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  );
}

/**
 * Manages initial focus, Tab focus trapping, optional Escape handling,
 * and focus restoration for modal dialogs and drawers.
 */
export function useDialogFocus(
  getContainer: () => HTMLElement | undefined,
  options?: UseDialogFocusOptions,
) {
  createEffect(
    () => true,
    () => {
      const prev = document.activeElement as HTMLElement | null;
      const container = getContainer();

      const raf = window.requestAnimationFrame(() => {
        const target =
          options?.initialFocus?.() ?? (container ? getFocusableElements(container)[0] : undefined);
        if (target) {
          target.focus();
        } else if (container) {
          if (!container.hasAttribute('tabindex')) {
            container.setAttribute('tabindex', '-1');
          }
          container.focus();
        }
      });

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && options?.onEscape) {
          e.preventDefault();
          e.stopPropagation();
          options.onEscape();
          return;
        }

        if (e.key !== 'Tab' || !container) return;
        const focusables = getFocusableElements(container);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !container.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !container.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      };

      container?.addEventListener('keydown', onKeyDown);

      onCleanup(() => {
        window.cancelAnimationFrame(raf);
        container?.removeEventListener('keydown', onKeyDown);
        if (prev && prev.isConnected) {
          prev.focus();
        }
      });
    },
  );
}

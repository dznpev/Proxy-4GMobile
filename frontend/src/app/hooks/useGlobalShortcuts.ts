import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { rotateAvailability } from '../../lib/status';
import { useDashboard } from '../providers/DashboardProvider';

const ROUTE_KEYS: Record<string, string> = {
  o: '/overview',
  d: '/device',
  h: '/history',
  l: '/logs',
  a: '/api-docs',
  s: '/settings',
};

/** True when keystrokes belong to a field rather than to global shortcuts. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(
    target.closest('input, textarea, select, [contenteditable="true"]'),
  );
}

/**
 * Global keyboard shortcuts: g + key navigation, Alt+R to rotate, ? for the
 * shortcut sheet. Pages own their field-level shortcuts (Logs `/`, Settings
 * Ctrl/Cmd+Enter) so they can honour their own disabled states.
 */
export function useGlobalShortcuts(
  onToggleHelp: () => void,
  enabled = true,
): void {
  const navigate = useNavigate();
  const { status, rotatePending, startRotation } = useDashboard();
  const liveRef = useRef({ status, rotatePending, startRotation, onToggleHelp, enabled });
  liveRef.current = { status, rotatePending, startRotation, onToggleHelp, enabled };

  useEffect(() => {
    let pendingAt = 0;

    const onKeyDown = (event: KeyboardEvent) => {
      if (!liveRef.current.enabled) return;
      if (event.defaultPrevented || event.isComposing) return;
      if (isEditableTarget(event.target)) return;

      if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'r') {
        event.preventDefault();
        const live = liveRef.current;
        if (rotateAvailability(live.status, live.rotatePending).canRotate) {
          void live.startRotation();
        }
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      if (event.key === '?') {
        event.preventDefault();
        liveRef.current.onToggleHelp();
        return;
      }

      const key = event.key.toLowerCase();
      if (pendingAt && Date.now() - pendingAt < 1200) {
        pendingAt = 0;
        const path = ROUTE_KEYS[key];
        if (path) {
          event.preventDefault();
          navigate(path);
        }
        return;
      }
      if (key === 'g') {
        pendingAt = Date.now();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [navigate]);
}

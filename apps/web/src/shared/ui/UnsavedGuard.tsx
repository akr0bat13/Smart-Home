import { useEffect } from 'react';
import { useBlocker } from 'react-router-dom';
import { useT } from '../i18n';
import { BottomSheet } from '.';

/** Blocks in-app navigation and tab close while `dirty`; asks before leaving. Never saves anything itself. */
export function UnsavedGuard({ dirty }: { dirty: boolean }) {
  const { t } = useT();
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [dirty]);
  if (blocker.state !== 'blocked') return null;
  return (
    <BottomSheet title={t('rf.unsaved')} onClose={() => blocker.reset()}>
      <div className="sheet-actions">
        <button type="button" className="btn btn-primary btn-lg" onClick={() => blocker.reset()}>{t('rf.keep')}</button>
        <button type="button" className="btn btn-stop btn-lg" onClick={() => blocker.proceed()}>{t('rf.leave')}</button>
      </div>
    </BottomSheet>
  );
}

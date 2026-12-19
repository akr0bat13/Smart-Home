import { NoAccess } from '../../shared/ui';
import { useT } from '../../shared/i18n';

export function ActivityLog() {
  const { t } = useT();
  return <NoAccess title={t('activity.title')} />;
}

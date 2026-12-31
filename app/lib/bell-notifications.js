import { readFieldReminders } from './field-reminders';
import { readOutingAlerts } from './field-notifications';
import { getAlertSettings, getPersonalNotifications } from './alert-service';
import { getRefusalNotifications } from './assignment-refusals';

export async function getBellNotifications(client, publisherId, today, options = {}) {
  const refusals = await getRefusalNotifications(client, publisherId, { today, versions: options.versions });
  if (options.includeField !== false) {
    const settings = options.settings ?? await getAlertSettings(client);
    options = { ...options, settings };
    refusals.unshift(...await readFieldReminders(client, publisherId, today, settings),
      ...await readOutingAlerts(client, publisherId, today, settings));
  }
  return getPersonalNotifications(client, publisherId, today, { ...options, refusals });
}

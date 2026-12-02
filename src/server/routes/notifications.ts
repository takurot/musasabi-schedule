import { success, type Ctx } from '../security/http';
import { getNotificationFeed } from '../services/deadline-notifications';

export const readNotifications = (clock: () => number) => async (c: Ctx) => {
  const { teamId, role } = c.get('principal');
  return success(c, await getNotificationFeed(c.env.DB, teamId, role, clock()));
};

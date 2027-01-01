import { useCallback, useEffect, useState } from 'react';
import { Badge, NavDropdown } from 'react-bootstrap';
import { useNavigate } from 'react-router-dom';
import { notificationsApi, type Notification } from '../services/api';
import { onMessage } from '../services/realtime';

/**
 * The in-app notifications: replies to your threads and changes to what you
 * follow. Opening the menu marks everything read — the bell's number means
 * "since you last looked", nothing subtler.
 */
function NotificationsBell() {
  const navigate = useNavigate();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);

  const load = useCallback(
    () =>
      notificationsApi
        .list(15)
        .then((page) => {
          setNotifications(page.notifications);
          setUnread(page.unread);
        })
        .catch(() => undefined),
    []
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(
    () =>
      onMessage((message) => {
        if (message.type === 'notification') void load();
      }),
    [load]
  );

  const openAll = (open: boolean) => {
    if (open) {
      void load();
    } else if (unread > 0) {
      void notificationsApi.markRead().then(() => setUnread(0));
    }
  };

  return (
    <NavDropdown
      align="end"
      id="notifications-bell"
      onToggle={openAll}
      title={
        <span aria-label={`Notifications, ${unread} unread`}>
          <svg
            className="notifications-bell-icon"
            width="18"
            height="18"
            viewBox="0 0 18 18"
            aria-hidden="true"
            focusable="false"
          >
            <path d="M9 2a4.75 4.75 0 0 0-4.75 4.75v3L2.75 12.5h12.5l-1.5-2.75v-3A4.75 4.75 0 0 0 9 2Z" />
            <path d="M7.25 15a1.9 1.9 0 0 0 3.5 0" />
          </svg>
          {unread > 0 && (
            <Badge bg="danger" pill className="ms-1">
              {unread}
            </Badge>
          )}
        </span>
      }
    >
      {notifications.length === 0 && (
        <NavDropdown.ItemText className="text-muted small">
          Nothing yet. Follow a process to hear about it.
        </NavDropdown.ItemText>
      )}
      {notifications.map((notification) => (
        <NavDropdown.Item
          key={notification.id}
          className={notification.read ? 'text-muted' : ''}
          onClick={() => {
            if (notification.map_id) {
              navigate(
                notification.target_kind === 'node' && notification.target_id
                  ? `/maps/${notification.map_id}/documentation#el-${notification.target_id}`
                  : `/maps/${notification.map_id}`
              );
            }
          }}
        >
          <div className="small">
            <strong>{notification.actor_label}</strong> {notification.detail}
          </div>
          <div className="text-muted" style={{ fontSize: '0.7rem' }}>
            {new Date(notification.created_at).toLocaleString()}
          </div>
        </NavDropdown.Item>
      ))}
    </NavDropdown>
  );
}

export default NotificationsBell;

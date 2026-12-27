import type { PluginView, ViewHandle } from '@ahpd/sdk';

/** Maximum recent webhook events / alerts kept per Instagram connector view. */
export const MAX_WEBHOOK_ALERTS = 10;

export interface WebhookAlertItem {
  /** Short badge/status heading, e.g. `401 · Auth failed` or `200 · Delivered`. */
  status: string;
  /** Human-readable detail including incoming `account id` when available. */
  detail: string;
  /** ISO timestamp of when the webhook request hit `/plugins/instagram`. */
  at: string;
}

export interface WebhookViewData {
  accountId: string;
  webhookPath: string;
  lastStatus: string;
  alerts: WebhookAlertItem[];
}

/**
 * Live connector `main` view showing the connector's Instagram Account, webhook path,
 * latest webhook status, and the last 10 webhook alerts (401/403 auth failures,
 * unmatched `account id` notices, ingest errors, and deliveries).
 */
export const WEBHOOK_VIEW: PluginView = {
  root: 'root',
  components: {
    root: { id: 'root', component: 'Column', children: ['phone', 'path', 'lastStatus', 'sep', 'heading', 'alerts'] },
    phone: { id: 'phone', component: 'KeyValue', label: 'Instagram Account', value: { path: '/accountId' } },
    path: { id: 'path', component: 'KeyValue', label: 'Webhook Path', value: { path: '/webhookPath' } },
    lastStatus: { id: 'lastStatus', component: 'KeyValue', label: 'Last Webhook', value: { path: '/lastStatus' } },
    sep: { id: 'sep', component: 'Divider' },
    heading: { id: 'heading', component: 'Text', text: 'Recent webhook alerts (last 10)' },
    alerts: { id: 'alerts', component: 'List', children: { path: '/alerts', componentId: 'alertRow' } },
    alertRow: { id: 'alertRow', component: 'Column', children: ['alertTop', 'alertDetail'] },
    alertTop: { id: 'alertTop', component: 'KeyValue', label: { path: 'status' }, child: 'alertAt' },
    alertAt: { id: 'alertAt', component: 'DateTime', value: { path: 'at' }, format: 'auto' },
    alertDetail: { id: 'alertDetail', component: 'Text', text: { path: 'detail' } },
  },
};

export interface WebhookMonitor {
  /** Attach an open connector's `ViewHandle` and render its current state. */
  attach(connectorId: string, accountId: string, view: ViewHandle | undefined): void;
  /** Detach a connector's view when closed. */
  detach(connectorId: string): void;
  /**
   * Record a webhook alert/event for specific connector IDs, or for ALL open connectors
   * when `connectorIds` is omitted / empty (e.g. a 401/403 or unmatched `account id`
   * that couldn't be attributed to a single connector).
   */
  record(entry: Omit<WebhookAlertItem, 'at'> & { at?: string }, connectorIds?: readonly string[]): void;
  /** Inspect recorded alerts for one connector (primarily for tests). */
  list(connectorId: string): WebhookAlertItem[];
}

export function createWebhookMonitor(): WebhookMonitor {
  const handles = new Map<string, { accountId: string; view: ViewHandle | undefined }>();
  const history = new Map<string, WebhookAlertItem[]>();
  const globalRecent: WebhookAlertItem[] = [];

  const dataFor = (connectorId: string, accountId: string): WebhookViewData => {
    const alerts = history.get(connectorId) ?? globalRecent.slice(0, MAX_WEBHOOK_ALERTS);
    return {
      accountId: accountId || '(not set)',
      webhookPath: '/plugins/instagram',
      lastStatus: alerts[0]?.status ?? 'Waiting for webhooks',
      alerts,
    };
  };

  const push = (connectorId: string): void => {
    const entry = handles.get(connectorId);
    if (entry?.view === undefined) return;
    entry.view.setViewData('/', dataFor(connectorId, entry.accountId), 'webhook');
  };

  return {
    attach: (connectorId, accountId, view) => {
      handles.set(connectorId, { accountId, view });
      if (!history.has(connectorId) && globalRecent.length > 0) {
        history.set(connectorId, [...globalRecent]);
      }
      if (view !== undefined) {
        view.showView({
          ...WEBHOOK_VIEW,
          dataModel: dataFor(connectorId, accountId) as unknown as Record<string, unknown>,
        }, 'webhook');
      }
    },

    detach: (connectorId) => {
      handles.delete(connectorId);
    },

    record: (entry, connectorIds) => {
      const item: WebhookAlertItem = {
        status: entry.status,
        detail: entry.detail,
        at: entry.at ?? new Date().toISOString(),
      };
      const targets = connectorIds !== undefined && connectorIds.length > 0
        ? connectorIds
        : [...handles.keys()];

      if (connectorIds === undefined || connectorIds.length === 0) {
        globalRecent.unshift(item);
        if (globalRecent.length > MAX_WEBHOOK_ALERTS) globalRecent.length = MAX_WEBHOOK_ALERTS;
      }

      for (const id of targets) {
        const list = history.get(id) ?? [];
        list.unshift(item);
        if (list.length > MAX_WEBHOOK_ALERTS) list.length = MAX_WEBHOOK_ALERTS;
        history.set(id, list);
        push(id);
      }
    },

    list: (connectorId) => [...(history.get(connectorId) ?? [])],
  };
}

// Minimal in-memory chrome.* stand-in for unit tests.
type Listener = (...args: never[]) => unknown;

class FakeEvent {
  listeners: Listener[] = [];
  addListener(fn: Listener): void {
    this.listeners.push(fn);
  }
  removeListener(fn: Listener): void {
    this.listeners = this.listeners.filter((l) => l !== fn);
  }
}

export interface FakeChrome {
  store: Record<string, unknown>;
  managed: Record<string, unknown>;
  events: Record<string, FakeEvent>;
  dynamicRules: unknown[];
  tabsUpdated: { tabId: number; url: string }[];
  alarms: Map<string, unknown>;
  optionsOpened: number;
  api: unknown;
}

export const EXT_ID = 'abcdefghijklmnopabcdefghijklmnop';

export function installFakeChrome(): FakeChrome {
  const fake: FakeChrome = { store: {}, managed: {}, events: {}, dynamicRules: [], tabsUpdated: [], alarms: new Map(), optionsOpened: 0, api: undefined };
  const ev = (name: string) => (fake.events[name] ??= new FakeEvent());
  const pick = (src: Record<string, unknown>, keys: string | string[] | null) => {
    if (keys === null) return { ...src };
    const list = Array.isArray(keys) ? keys : [keys];
    return Object.fromEntries(list.filter((k) => k in src).map((k) => [k, structuredClone(src[k])]));
  };
  const alarms = fake.alarms;
  const api = {
    runtime: {
      id: EXT_ID,
      getURL: (p: string) => `chrome-extension://${EXT_ID}/${p}`,
      getManifest: () => ({ version: '0.1.0' }),
      onInstalled: ev('onInstalled'),
      onStartup: ev('onStartup'),
      onMessage: ev('onMessage'),
      OnInstalledReason: { INSTALL: 'install', UPDATE: 'update' },
      sendMessage: async () => undefined,
      openOptionsPage: async () => void fake.optionsOpened++,
    },
    action: { onClicked: ev('actionClicked') },
    storage: {
      local: {
        get: async (keys: string | string[] | null) => pick(fake.store, keys),
        set: async (items: Record<string, unknown>) => void Object.assign(fake.store, structuredClone(items)),
        remove: async (key: string) => {
          fake.store = Object.fromEntries(Object.entries(fake.store).filter(([k]) => k !== key));
        },
      },
      managed: { get: async () => ({ ...fake.managed }), onChanged: ev('managedChanged') },
    },
    alarms: {
      get: async (n: string) => alarms.get(n),
      create: async (n: string, info: unknown) => void alarms.set(n, info),
      onAlarm: ev('onAlarm'),
    },
    tabs: {
      onUpdated: ev('tabsOnUpdated'),
      create: async () => ({}),
      update: async (tabId: number, props: { url: string }) => void fake.tabsUpdated.push({ tabId, url: props.url }),
    },
    identity: {
      AccountStatus: { ANY: 'ANY' },
      getProfileUserInfo: async () => ({ email: 'user@example.com', id: '1' }),
    },
    management: { getAll: async () => [] },
    declarativeNetRequest: {
      RuleActionType: { BLOCK: 'block' },
      ResourceType: { MAIN_FRAME: 'main_frame', SUB_FRAME: 'sub_frame' },
      getDynamicRules: async () => fake.dynamicRules,
      updateDynamicRules: async (u: { removeRuleIds: number[]; addRules: unknown[] }) => {
        fake.dynamicRules = u.addRules;
      },
    },
    i18n: { getMessage: (k: string, subs?: string[]) => `${k}${subs ? `(${subs.join('|')})` : ''}`, getUILanguage: () => 'tr' },
  };
  fake.api = api;
  (globalThis as unknown as { chrome: unknown }).chrome = api;
  (globalThis as unknown as { __DEV__: boolean }).__DEV__ = false;
  return fake;
}

/** Invokes the first listener of an event (e.g. onMessage) and returns its async response. */
export function callMessageListener(fake: FakeChrome, msg: unknown, sender: object): Promise<unknown> {
  const listener = fake.events.onMessage?.listeners[0] as unknown as
    | ((m: unknown, s: object, respond: (r: unknown) => void) => boolean)
    | undefined;
  if (!listener) throw new Error('no onMessage listener');
  return new Promise((resolve) => {
    const async = listener(msg, sender, resolve);
    if (!async) resolve('__rejected__');
  });
}

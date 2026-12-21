export type FieldSource = 'env' | 'file' | 'default';

export const DEFAULT_TIMEOUT_MS = 30_000;

export type FieldType = 'string' | 'number' | 'projects' | 'people' | 'trees';

export interface SettingsField {
  key: string;
  path: string;
  envVar?: string;
  type: FieldType;
  required: boolean;
  secret: boolean;
  default: unknown;
  min?: number;
  max?: number;
}

export const SETTINGS_FIELDS: SettingsField[] = [
  {
    key: 'idleTimeoutMs',
    path: 'timeouts.idleMs',
    envVar: 'TT_TESTOPS_IDLE_TIMEOUT_MS',
    type: 'number',
    required: false,
    secret: false,
    default: DEFAULT_TIMEOUT_MS,
    min: 1,
    max: 2_147_483_647,
  },
  {
    key: 'lockTimeoutMs',
    path: 'timeouts.lockMs',
    envVar: 'TT_TESTOPS_LOCK_TIMEOUT_MS',
    type: 'number',
    required: false,
    secret: false,
    default: DEFAULT_TIMEOUT_MS,
    min: 1,
    max: 2_147_483_647,
  },
  {
    key: 'baseUrl',
    path: 'servers.testops.baseUrl',
    envVar: 'TT_TESTOPS_SERVER_TESTOPS_BASE_URL',
    type: 'string',
    required: true,
    secret: false,
    default: undefined,
  },
  {
    key: 'token',
    path: 'testops.token',
    envVar: 'TT_TESTOPS_SERVER_TESTOPS_TOKEN',
    type: 'string',
    required: true,
    secret: true,
    default: undefined,
  },
  {
    key: 'defaultProject',
    path: 'defaultProject',
    envVar: 'TT_TESTOPS_DEFAULT_PROJECT',
    type: 'number',
    required: false,
    secret: false,
    default: undefined,
  },
  {
    key: 'projects',
    path: 'projects',
    type: 'projects',
    required: false,
    secret: false,
    default: {},
  },
  {
    key: 'people',
    path: 'people',
    type: 'people',
    required: false,
    secret: false,
    default: {},
  },
  {
    key: 'trees',
    path: 'trees',
    type: 'trees',
    required: false,
    secret: false,
    default: {},
  },
  {
    key: 'formatFile',
    path: 'formatFile',
    envVar: 'TT_TESTOPS_FORMAT_FILE',
    type: 'string',
    required: false,
    secret: false,
    default: undefined,
  },
  {
    key: 'description',
    path: 'description',
    type: 'string',
    required: false,
    secret: false,
    default: undefined,
  },
];

export function fieldByKey(key: string): SettingsField {
  const field = SETTINGS_FIELDS.find((f) => f.key === key);
  if (!field) throw new Error(`Неизвестное поле настроек: ${key}`);
  return field;
}

export function getByPath(root: unknown, path: string): unknown {
  let current: unknown = root;
  for (const segment of path.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

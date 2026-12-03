/**
 * The shapes of artifact integrations: a recorded entry, its bindings and runs,
 * and the ledger that keeps them.
 *
 * Copied field for field from VS Code's, so a window reads what this host
 * writes and a later plan adds no field.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L18-L39
 */

/** Any JSON value a binding's checkpoint or a run's input may hold. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L15
export type ArtifactJsonValue = null | boolean | number | string | readonly ArtifactJsonValue[] | { readonly [key: string]: ArtifactJsonValue };

/** The chat, and the turn, that recorded an entry. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L19-L22
export interface ArtifactOrigin {
  chat: string;
  turnId?: string;
}

/** A recorded entry, as an integration sees it. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L24-L30
export interface ArtifactRecord {
  id: string;
  resource: string;
  label: string;
  isArtifact?: boolean;
  origin?: ArtifactOrigin;
}

/** Who runs an integration: this host, as `host` at `self`. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L36-L40
export interface ArtifactAuthority {
  id: string;
  targetHost: string;
  location: 'host' | 'client';
}

/** Where an automation option's choice is offered, with what it may run. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L222-L242
export type ArtifactAutomationOption = {
  id: string;
  label: string;
  description: string;
  actionIds: readonly string[];
  maxAttempts: number;
  consentVersion?: string;
} & (
  | { kind: 'boolean'; defaultValue: false }
  | {
    kind: 'enum';
    choices: readonly { value: string; label: string; description?: string }[];
    disabledValue: string;
    defaultValue: string;
  }
);

/** Who asked for a change: a person, or an agent through its tools. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L251-L258
export type ArtifactActor =
  | { kind: 'user' }
  | { kind: 'agent'; chat: string; turnId?: string; autoApproved?: boolean };

/** Why an automation was turned off by itself. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L244-L249
export interface ArtifactAutomationDisablement {
  reason: string;
  attempts: number;
  lastRunId?: string;
}

/** An integration's automation values on one binding. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L260-L274
export interface ArtifactAutomationConfiguration {
  revision: number;
  values: Record<string, boolean | string>;
  generations: Record<string, number>;
  enabledAt?: Record<string, number>;
  grants?: Record<string, ArtifactActor>;
  disabledBy?: Record<string, ArtifactActor>;
  disablements: Record<string, ArtifactAutomationDisablement>;
}

/** The state of one integration on one recorded entry of one session. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationStore.ts#L17-L29
export interface ArtifactStoredBinding {
  id: string;
  session: string;
  artifact: ArtifactRecord;
  integrationId: string;
  runtimeId: string;
  credentialScope: string;
  resourceKey: string;
  options: readonly ArtifactAutomationOption[];
  consent: Record<string, string>;
  configuration: ArtifactAutomationConfiguration;
  checkpoint: { revision: number; value?: ArtifactJsonValue };
}

/** The states a run passes through. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L420
export type ArtifactRunState = 'queued' | 'preparing' | 'blocked' | 'submitted' | 'running' | 'completed' | 'skipped' | 'failed' | 'cancelled' | 'interrupted';

/** What a prompt run was handed to. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L422-L424
export type ArtifactPromptReceipt =
  | { kind: 'queued'; queuedMessageId: string }
  | { kind: 'turn'; turnId: string };

/** One run of an action on a binding. This plan writes none; a later one does. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L426-L458
export interface ArtifactRun {
  id: string;
  bindingId: string;
  integrationId: string;
  actionId: string;
  actionKind: 'code' | 'prompt';
  actionConsent: string;
  source: 'manual' | 'automation';
  requestedBy?: ArtifactActor;
  generalAction?: boolean;
  requestId: string;
  state: ArtifactRunState;
  createdAt: number;
  updatedAt: number;
  reason: string;
  input?: ArtifactJsonValue;
  optionId?: string;
  configurationRevision?: number;
  generation?: number;
  occurrenceKey?: string;
  retryOf?: string;
  chat?: string;
  admission?: 'atomic' | 'bestEffort';
  receipt?: ArtifactPromptReceipt;
  prompt?: { text: string; details?: readonly unknown[] };
  presentation?: Record<string, unknown>;
  dispatched: boolean;
  indeterminate?: boolean;
  result?: ArtifactJsonValue;
}

/** The ledger: every binding and run, one file. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationStore.ts#L31-L37
export interface ArtifactIntegrationState {
  version: 1;
  authority: string;
  revision: number;
  bindings: ArtifactStoredBinding[];
  runs: ArtifactRun[];
}

/**
 * Where the ledger is kept: one text, read once and written whole.
 *
 * A successful write is durable and atomic; only an
 * `ArtifactStorageCommitError` may reject after the new text replaced the old.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactRuntime.ts#L157-L161
 */
export interface ArtifactIntegrationStorage {
  /** What names the file, hashed into the authority; left out, the ledger is in memory and ephemeral. */
  resource?: string;
  /** The text kept last, or nothing where none was. */
  read(): Promise<string | undefined>;
  /** Keep this text in place of what was kept. */
  write(text: string): Promise<void>;
}

/** Whether a view or its details can be trusted to be current. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L41-L56
export type ArtifactAvailability =
  | { kind: 'available'; observedAt?: number }
  | { kind: 'loading' }
  | { kind: 'stale' | 'unavailable' | 'error'; reason: string; observedAt?: number }
  | { kind: 'authenticationRequired'; reason: string; observedAt?: number; authorizationUrl?: string };

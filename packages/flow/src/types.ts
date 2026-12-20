/** Deterministic flow definition and runtime state types for `@ahpd/flow`. */

export type MatcherKind =
  | 'any'
  | 'exact'
  | 'contains'
  | 'prefix'
  | 'regex'
  | 'br_document'
  | 'date'
  | 'email'
  | 'phone'
  | 'key';

export interface AskOption {
  key: string;
  label: string;
  description?: string;
  next: string;
  match?: { kind: MatcherKind; value?: string }[];
}

export interface AskCapture {
  match: MatcherKind;
  value?: string;
  var: string;
}

export interface RouterBranch {
  when?: string;
  else?: boolean;
  next: string;
}

export type FlowNode =
  | {
    type: 'say';
    text?: string;
    media?: { kind: 'image' | 'audio' | 'video' | 'document'; uri: string; caption?: string; filename?: string };
    template?: { name: string; language?: string; values?: Record<string, string> | string[] };
    next?: string;
  }
  | {
    type: 'ask';
    text: string;
    button?: string;
    options?: AskOption[];
    /** Alias for `options` (matches messaging/WhatsApp `choices` vocabulary). */
    choices?: AskOption[];
    capture?: AskCapture;
    attempts?: number;
    on_invalid?: { text?: string; next?: string };
    on_max?: { text?: string; next: string };
    timeout?: { after: string; next: string };
    next?: string;
  }
  | {
    type: 'router';
    branches: RouterBranch[];
  }
  | {
    type: 'set';
    vars: Record<string, unknown>;
    next?: string;
  }
  | {
    type: 'call';
    tool: string;
    input?: Record<string, unknown>;
    as?: string;
    timeout?: string;
    next?: string;
    on_error?: string;
  }
  | {
    type: 'flow';
    target: string;
    return?: boolean;
    next?: string;
  }
  | {
    type: 'handoff';
    team?: string;
    person?: string;
    bot?: string;
    say?: string;
    note?: string;
  }
  | {
    type: 'agent';
    bot?: string;
    prompt?: string;
    as?: string;
    note?: string;
    next?: string;
  }
  | {
    type: 'wait';
    after: string;
    next: string;
  }
  | {
    type: 'end';
    result?: unknown;
  };

export interface FlowDefinition {
  id: string;
  title?: string;
  description?: string;
  owner?: string;
  entry: string;
  nodes: Record<string, FlowNode>;
}

export interface FlowReturnFrame {
  flowId: string;
  nextNode: string;
}

export interface FlowRunState {
  id: string;
  flowId: string;
  currentNode?: string | undefined;
  waiting?: 'ask' | 'wait' | undefined;
  attempts: number;
  runVars: Record<string, unknown>;
  conversationVars: Record<string, unknown>;
  contactVars: Record<string, unknown>;
  stack: FlowReturnFrame[];
  done: boolean;
  result?: unknown;
  updatedAt: string;
}

export interface FlowOptions {
  /** Maximum steps executed per input before halting (default 32). */
  maxSteps?: number;
  /** Default tool call timeout in milliseconds (default 30000). */
  defaultCallTimeoutMs?: number;
}

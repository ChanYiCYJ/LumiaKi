export const AGENT_LIFECYCLE_PHASES = [
  'initialize',
  'prompt',
  'streaming',
  'tool_execution',
  'prepare_next_turn',
  'finish',
  'abort',
  'error',
] as const;

export type AgentLifecyclePhase = (typeof AGENT_LIFECYCLE_PHASES)[number];
export type AgentLifecycleState = 'idle' | AgentLifecyclePhase;

const ACTIVE_STATES: ReadonlySet<AgentLifecycleState> = new Set([
  'initialize',
  'prompt',
  'streaming',
  'tool_execution',
  'prepare_next_turn',
]);

const ALLOWED: Readonly<Record<AgentLifecycleState, readonly AgentLifecycleState[]>> = {
  idle: ['initialize'],
  initialize: ['prompt', 'abort', 'error'],
  prompt: ['streaming', 'prepare_next_turn', 'finish', 'abort', 'error'],
  streaming: ['tool_execution', 'prepare_next_turn', 'finish', 'abort', 'error'],
  tool_execution: ['streaming', 'prepare_next_turn', 'finish', 'abort', 'error'],
  prepare_next_turn: ['streaming', 'finish', 'abort', 'error'],
  finish: [],
  abort: [],
  error: [],
};

export type LifecycleTransition = {
  from: AgentLifecycleState;
  to: AgentLifecyclePhase;
  at: number;
};

export class InvalidLifecycleTransitionError extends Error {
  constructor(from: AgentLifecycleState, to: AgentLifecyclePhase) {
    super(`Invalid agent lifecycle transition: ${from} -> ${to}`);
    this.name = 'InvalidLifecycleTransitionError';
  }
}

/**
 * Enforces the lifecycle contract:
 * initialize → prompt → streaming ↔ tool_execution → prepare_next_turn → … → finish
 * Any active state can end in abort or error. Terminal states cannot transition.
 */
export class AgentLifecycle {
  private currentState: AgentLifecycleState = 'idle';
  private readonly transitions: LifecycleTransition[] = [];
  private readonly onChange?: (transition: LifecycleTransition) => void;

  constructor(onChange?: (transition: LifecycleTransition) => void) {
    this.onChange = onChange;
  }

  get state(): AgentLifecycleState {
    return this.currentState;
  }

  get isTerminal(): boolean {
    return this.currentState === 'finish' || this.currentState === 'abort' || this.currentState === 'error';
  }

  get history(): readonly LifecycleTransition[] {
    return this.transitions;
  }

  canTransition(to: AgentLifecyclePhase): boolean {
    return !this.isTerminal && ALLOWED[this.currentState].includes(to);
  }

  transition(to: AgentLifecyclePhase): LifecycleTransition {
    if (this.isTerminal) {
      throw new InvalidLifecycleTransitionError(this.currentState, to);
    }
    if (!ACTIVE_STATES.has(this.currentState) && this.currentState !== 'idle') {
      throw new InvalidLifecycleTransitionError(this.currentState, to);
    }
    if (!ALLOWED[this.currentState].includes(to)) {
      throw new InvalidLifecycleTransitionError(this.currentState, to);
    }
    const transition: LifecycleTransition = {
      from: this.currentState,
      to,
      at: Date.now(),
    };
    this.currentState = to;
    this.transitions.push(transition);
    this.onChange?.(transition);
    return transition;
  }

  start(): LifecycleTransition {
    return this.transition('initialize');
  }

  finish(): LifecycleTransition {
    return this.transition('finish');
  }

  abort(): LifecycleTransition {
    return this.transition('abort');
  }

  error(): LifecycleTransition {
    return this.transition('error');
  }
}

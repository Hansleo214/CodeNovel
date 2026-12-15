export interface PythonMethodTemplate {
  readonly name: string;
  readonly signature: string;
  readonly skeletonSignature: string;
  /** Statement blocks inside the method (each block is 1..4 valid Python lines, indent = 8 spaces). */
  readonly blocks: readonly (readonly string[])[];
  /** Guaranteed final return/closing statement if paragraph stream ends early. */
  readonly closingBlock: readonly string[];
}

export interface PythonModuleTemplate {
  readonly domainId: string;
  readonly imports: readonly string[];
  readonly constants: readonly string[];
  readonly className: string;
  readonly methods: readonly PythonMethodTemplate[];
}

export const PYTHON_TEMPLATES: readonly PythonModuleTemplate[] = [
  {
    domainId: 'session_manager',
    imports: [
      'import logging',
      'from datetime import datetime, timedelta',
      'from typing import Dict, Optional'
    ],
    constants: ['DEFAULT_SESSION_TTL = 1800', 'MAX_ACTIVE_SESSIONS = 256'],
    className: 'SessionManager',
    methods: [
      {
        name: '__init__',
        signature: 'def __init__(self, ttl_seconds: int = DEFAULT_SESSION_TTL) -> None:',
        skeletonSignature: 'INIT_FIELDS',
        blocks: [
          ['self._ttl = ttl_seconds', 'self._sessions: Dict[str, datetime] = {}'],
          ['self._status = "initialized"', 'self._last_cleanup = datetime.now()']
        ],
        closingBlock: ['logging.debug("SessionManager ready: ttl=%d", self._ttl)']
      },
      {
        name: 'create_session',
        signature: 'def create_session(self, user_id: str) -> str:',
        skeletonSignature: 'IF_GUARD_RET',
        blocks: [
          ['if not user_id:', '    raise ValueError("user_id cannot be empty")'],
          ['if len(self._sessions) >= MAX_ACTIVE_SESSIONS:', '    self.prune_expired()'],
          ['token = f"sess_{user_id}_{int(datetime.now().timestamp())}"', 'self._sessions[token] = datetime.now()']
        ],
        closingBlock: ['return token']
      },
      {
        name: 'prune_expired',
        signature: 'def prune_expired(self) -> int:',
        skeletonSignature: 'FOR_FILTER_RET',
        blocks: [
          ['cutoff = datetime.now() - timedelta(seconds=self._ttl)', 'expired = []'],
          ['for token, created in self._sessions.items():', '    if created < cutoff:', '        expired.append(token)'],
          ['for token in expired:', '    self._sessions.pop(token, None)']
        ],
        closingBlock: ['self._last_cleanup = datetime.now()', 'return len(expired)']
      },
      {
        name: 'touch_session',
        signature: 'def touch_session(self, token: str) -> Optional[datetime]:',
        skeletonSignature: 'TRY_EXCEPT_LOG_RET',
        blocks: [
          ['try:', '    previous = self._sessions[token]', 'except KeyError:', '    logging.warning("Unknown session token")', '    return None'],
          ['self._sessions[token] = datetime.now()', 'self._status = "active"']
        ],
        closingBlock: ['return previous']
      }
    ]
  },
  {
    domainId: 'cache_store',
    imports: [
      'import time',
      'from collections import OrderedDict',
      'from typing import Any, Optional, Tuple'
    ],
    constants: ['DEFAULT_CACHE_CAPACITY = 128', 'CACHE_VERSION = "1.2"'],
    className: 'CacheStore',
    methods: [
      {
        name: '__init__',
        signature: 'def __init__(self, capacity: int = DEFAULT_CACHE_CAPACITY) -> None:',
        skeletonSignature: 'INIT_FIELDS',
        blocks: [
          ['self._capacity = max(1, capacity)', 'self._entries: OrderedDict[str, Tuple[Any, float]] = OrderedDict()'],
          ['self._hits = 0', 'self._misses = 0']
        ],
        closingBlock: ['self._created_at = time.monotonic()']
      },
      {
        name: 'get_entry',
        signature: 'def get_entry(self, key: str) -> Optional[Any]:',
        skeletonSignature: 'IF_ELIF_ELSE_RET',
        blocks: [
          ['if key not in self._entries:', '    self._misses += 1', '    return None'],
          ['value, expires_at = self._entries[key]', 'now = time.monotonic()'],
          ['if expires_at > 0 and now > expires_at:', '    self._entries.pop(key, None)', '    self._misses += 1', '    return None', 'else:', '    self._entries.move_to_end(key)', '    self._hits += 1']
        ],
        closingBlock: ['return value']
      },
      {
        name: 'put_entry',
        signature: 'def put_entry(self, key: str, value: Any, ttl: float = 0.0) -> int:',
        skeletonSignature: 'WHILE_STEP_RET',
        blocks: [
          ['expires_at = time.monotonic() + ttl if ttl > 0 else 0.0', 'self._entries[key] = (value, expires_at)'],
          ['self._entries.move_to_end(key)', 'evicted = 0'],
          ['while len(self._entries) > self._capacity:', '    self._entries.popitem(last=False)', '    evicted += 1']
        ],
        closingBlock: ['return evicted']
      },
      {
        name: 'snapshot_stats',
        signature: 'def snapshot_stats(self) -> dict:',
        skeletonSignature: 'DICT_AGG_RET',
        blocks: [
          ['total = self._hits + self._misses', 'ratio = round(self._hits / total, 4) if total else 0.0'],
          ['summary = {"version": CACHE_VERSION, "size": len(self._entries), "hit_ratio": ratio}']
        ],
        closingBlock: ['return summary']
      }
    ]
  },
  {
    domainId: 'event_bus',
    imports: [
      'import logging',
      'from collections import defaultdict',
      'from typing import Any, Callable, DefaultDict, List'
    ],
    constants: ['MAX_SUBSCRIBERS_PER_TOPIC = 32'],
    className: 'EventBus',
    methods: [
      {
        name: '__init__',
        signature: 'def __init__(self) -> None:',
        skeletonSignature: 'INIT_FIELDS',
        blocks: [
          ['self._topics: DefaultDict[str, List[Callable[[Any], None]]] = defaultdict(list)', 'self._dispatched = 0'],
          ['self._errors = 0']
        ],
        closingBlock: ['logging.debug("EventBus initialized")']
      },
      {
        name: 'subscribe',
        signature: 'def subscribe(self, topic: str, handler: Callable[[Any], None]) -> bool:',
        skeletonSignature: 'IF_GUARD_RET',
        blocks: [
          ['handlers = self._topics[topic]', 'if len(handlers) >= MAX_SUBSCRIBERS_PER_TOPIC:', '    return False'],
          ['if handler not in handlers:', '    handlers.append(handler)']
        ],
        closingBlock: ['return True']
      },
      {
        name: 'publish',
        signature: 'def publish(self, topic: str, payload: Any) -> int:',
        skeletonSignature: 'FOR_TRY_RET',
        blocks: [
          ['delivered = 0', 'handlers = list(self._topics.get(topic, ()))'],
          ['for handler in handlers:', '    try:', '        handler(payload)', '        delivered += 1', '    except Exception:', '        self._errors += 1'],
          ['self._dispatched += delivered']
        ],
        closingBlock: ['return delivered']
      },
      {
        name: 'list_topics',
        signature: 'def list_topics(self) -> List[str]:',
        skeletonSignature: 'SORT_SLICE_RET',
        blocks: [
          ['active = [name for name, items in self._topics.items() if items]', 'active.sort()']
        ],
        closingBlock: ['return active']
      }
    ]
  },
  {
    domainId: 'task_scheduler',
    imports: [
      'import heapq',
      'import time',
      'from typing import List, Optional, Tuple'
    ],
    constants: ['DEFAULT_PRIORITY = 10', 'MAX_PENDING_TASKS = 512'],
    className: 'TaskScheduler',
    methods: [
      {
        name: '__init__',
        signature: 'def __init__(self, max_pending: int = MAX_PENDING_TASKS) -> None:',
        skeletonSignature: 'INIT_FIELDS',
        blocks: [
          ['self._max_pending = max_pending', 'self._queue: List[Tuple[int, float, str]] = []'],
          ['self._completed = 0']
        ],
        closingBlock: ['self._paused = False']
      },
      {
        name: 'enqueue',
        signature: 'def enqueue(self, task_id: str, priority: int = DEFAULT_PRIORITY) -> bool:',
        skeletonSignature: 'IF_GUARD_RET',
        blocks: [
          ['if self._paused or len(self._queue) >= self._max_pending:', '    return False'],
          ['entry = (priority, time.monotonic(), task_id)', 'heapq.heappush(self._queue, entry)']
        ],
        closingBlock: ['return True']
      },
      {
        name: 'drain_ready',
        signature: 'def drain_ready(self, batch_limit: int = 8) -> List[str]:',
        skeletonSignature: 'WHILE_STEP_RET',
        blocks: [
          ['selected: List[str] = []', 'remaining = max(1, batch_limit)'],
          ['while self._queue and remaining > 0:', '    _, _, task_id = heapq.heappop(self._queue)', '    selected.append(task_id)', '    remaining -= 1'],
          ['self._completed += len(selected)']
        ],
        closingBlock: ['return selected']
      },
      {
        name: 'peek_next',
        signature: 'def peek_next(self) -> Optional[str]:',
        skeletonSignature: 'IF_ELIF_ELSE_RET',
        blocks: [
          ['if not self._queue:', '    return None', 'else:', '    _, _, task_id = self._queue[0]']
        ],
        closingBlock: ['return task_id']
      }
    ]
  },
  {
    domainId: 'config_loader',
    imports: [
      'import os',
      'from typing import Dict, Mapping, Optional'
    ],
    constants: ['ENV_PREFIX = "APP_"', 'DEFAULT_TIMEOUT_MS = 5000'],
    className: 'ConfigLoader',
    methods: [
      {
        name: '__init__',
        signature: 'def __init__(self, defaults: Optional[Mapping[str, str]] = None) -> None:',
        skeletonSignature: 'INIT_FIELDS',
        blocks: [
          ['self._values: Dict[str, str] = dict(defaults or {})', 'self._loaded = False'],
          ['self._source = "memory"']
        ],
        closingBlock: ['self._values.setdefault("timeout_ms", str(DEFAULT_TIMEOUT_MS))']
      },
      {
        name: 'merge_env',
        signature: 'def merge_env(self, environ: Optional[Mapping[str, str]] = None) -> int:',
        skeletonSignature: 'FOR_FILTER_RET',
        blocks: [
          ['source = environ if environ is not None else os.environ', 'updated = 0'],
          ['for key, val in source.items():', '    if key.startswith(ENV_PREFIX):', '        norm = key[len(ENV_PREFIX):].lower()', '        self._values[norm] = val', '        updated += 1'],
          ['self._loaded = True', 'self._source = "env"']
        ],
        closingBlock: ['return updated']
      },
      {
        name: 'get_int',
        signature: 'def get_int(self, key: str, fallback: int = 0) -> int:',
        skeletonSignature: 'TRY_EXCEPT_LOG_RET',
        blocks: [
          ['raw = self._values.get(key)', 'if raw is None:', '    return fallback'],
          ['try:', '    parsed = int(raw.strip())', 'except ValueError:', '    return fallback']
        ],
        closingBlock: ['return parsed']
      },
      {
        name: 'export_sorted_keys',
        signature: 'def export_sorted_keys(self) -> list:',
        skeletonSignature: 'SORT_SLICE_RET',
        blocks: [
          ['keys = sorted(self._values.keys())', 'preview = keys[:32]']
        ],
        closingBlock: ['return preview']
      }
    ]
  },
  {
    domainId: 'metrics_collector',
    imports: [
      'from collections import defaultdict',
      'from typing import DefaultDict, Dict, List'
    ],
    constants: ['MAX_SAMPLES_PER_METRIC = 200'],
    className: 'MetricsCollector',
    methods: [
      {
        name: '__init__',
        signature: 'def __init__(self) -> None:',
        skeletonSignature: 'INIT_FIELDS',
        blocks: [
          ['self._counters: DefaultDict[str, int] = defaultdict(int)', 'self._timings: DefaultDict[str, List[float]] = defaultdict(list)']
        ],
        closingBlock: ['self._flushed_count = 0']
      },
      {
        name: 'increment',
        signature: 'def increment(self, name: str, delta: int = 1) -> int:',
        skeletonSignature: 'IF_GUARD_RET',
        blocks: [
          ['if delta == 0:', '    return self._counters[name]'],
          ['self._counters[name] += delta']
        ],
        closingBlock: ['return self._counters[name]']
      },
      {
        name: 'record_timing',
        signature: 'def record_timing(self, name: str, duration_ms: float) -> int:',
        skeletonSignature: 'WHILE_STEP_RET',
        blocks: [
          ['bucket = self._timings[name]', 'bucket.append(max(0.0, duration_ms))'],
          ['while len(bucket) > MAX_SAMPLES_PER_METRIC:', '    bucket.pop(0)']
        ],
        closingBlock: ['return len(bucket)']
      },
      {
        name: 'compute_averages',
        signature: 'def compute_averages(self) -> Dict[str, float]:',
        skeletonSignature: 'DICT_AGG_RET',
        blocks: [
          ['report: Dict[str, float] = {}'],
          ['for name, samples in self._timings.items():', '    if samples:', '        report[name] = round(sum(samples) / len(samples), 2)'],
          ['self._flushed_count += 1']
        ],
        closingBlock: ['return report']
      }
    ]
  },
  {
    domainId: 'pipeline_runner',
    imports: [
      'import logging',
      'from typing import Any, Callable, List'
    ],
    constants: ['MAX_PIPELINE_STAGES = 16'],
    className: 'PipelineRunner',
    methods: [
      {
        name: '__init__',
        signature: 'def __init__(self, name: str = "default") -> None:',
        skeletonSignature: 'INIT_FIELDS',
        blocks: [
          ['self._name = name', 'self._stages: List[Callable[[Any], Any]] = []'],
          ['self._runs = 0']
        ],
        closingBlock: ['logging.debug("Pipeline %s created", self._name)']
      },
      {
        name: 'add_stage',
        signature: 'def add_stage(self, fn: Callable[[Any], Any]) -> int:',
        skeletonSignature: 'IF_GUARD_RET',
        blocks: [
          ['if len(self._stages) >= MAX_PIPELINE_STAGES:', '    raise RuntimeError("Pipeline stage limit reached")'],
          ['self._stages.append(fn)']
        ],
        closingBlock: ['return len(self._stages)']
      },
      {
        name: 'execute',
        signature: 'def execute(self, initial_payload: Any) -> Any:',
        skeletonSignature: 'FOR_TRY_RET',
        blocks: [
          ['current = initial_payload', 'self._runs += 1'],
          ['for idx, stage in enumerate(self._stages):', '    try:', '        current = stage(current)', '    except Exception:', '        logging.error("Stage %d failed", idx)', '        raise']
        ],
        closingBlock: ['return current']
      },
      {
        name: 'describe',
        signature: 'def describe(self) -> dict:',
        skeletonSignature: 'DICT_AGG_RET',
        blocks: [
          ['info = {"name": self._name, "stages": len(self._stages), "runs": self._runs}']
        ],
        closingBlock: ['return info']
      }
    ]
  },
  {
    domainId: 'retry_controller',
    imports: [
      'from typing import List'
    ],
    constants: ['BASE_BACKOFF_MS = 100', 'MAX_BACKOFF_MS = 10000'],
    className: 'RetryController',
    methods: [
      {
        name: '__init__',
        signature: 'def __init__(self, max_attempts: int = 4) -> None:',
        skeletonSignature: 'INIT_FIELDS',
        blocks: [
          ['self._max_attempts = max(1, max_attempts)', 'self._history: List[int] = []']
        ],
        closingBlock: ['self._last_delay = 0']
      },
      {
        name: 'next_delay_ms',
        signature: 'def next_delay_ms(self, attempt: int) -> int:',
        skeletonSignature: 'IF_ELIF_ELSE_RET',
        blocks: [
          ['if attempt <= 0:', '    delay = BASE_BACKOFF_MS', 'elif attempt >= self._max_attempts:', '    delay = MAX_BACKOFF_MS', 'else:', '    delay = min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * (2 ** attempt))'],
          ['self._last_delay = delay', 'self._history.append(delay)']
        ],
        closingBlock: ['return delay']
      },
      {
        name: 'should_retry',
        signature: 'def should_retry(self, attempt: int, retryable: bool) -> bool:',
        skeletonSignature: 'IF_GUARD_RET',
        blocks: [
          ['if not retryable:', '    return False'],
          ['allowed = attempt < self._max_attempts']
        ],
        closingBlock: ['return allowed']
      },
      {
        name: 'recent_delays',
        signature: 'def recent_delays(self, limit: int = 5) -> List[int]:',
        skeletonSignature: 'SORT_SLICE_RET',
        blocks: [
          ['window = self._history[-max(1, limit):]', 'ordered = sorted(window)']
        ],
        closingBlock: ['return ordered']
      }
    ]
  },
  {
    domainId: 'rate_limiter',
    imports: [
      'import time',
      'from typing import Dict'
    ],
    constants: ['DEFAULT_RATE_PER_SEC = 20.0', 'DEFAULT_BURST = 40.0'],
    className: 'RateLimiter',
    methods: [
      {
        name: '__init__',
        signature: 'def __init__(self, rate: float = DEFAULT_RATE_PER_SEC, burst: float = DEFAULT_BURST) -> None:',
        skeletonSignature: 'INIT_FIELDS',
        blocks: [
          ['self._rate = max(0.1, rate)', 'self._burst = max(1.0, burst)'],
          ['self._tokens: Dict[str, float] = {}', 'self._updated: Dict[str, float] = {}']
        ],
        closingBlock: ['self._rejected = 0']
      },
      {
        name: 'allow',
        signature: 'def allow(self, key: str, cost: float = 1.0) -> bool:',
        skeletonSignature: 'IF_ELIF_ELSE_RET',
        blocks: [
          ['now = time.monotonic()', 'last = self._updated.get(key, now)', 'elapsed = max(0.0, now - last)'],
          ['available = min(self._burst, self._tokens.get(key, self._burst) + elapsed * self._rate)', 'self._updated[key] = now'],
          ['if available >= cost:', '    self._tokens[key] = available - cost', '    return True', 'else:', '    self._tokens[key] = available', '    self._rejected += 1']
        ],
        closingBlock: ['return False']
      },
      {
        name: 'reset_idle',
        signature: 'def reset_idle(self, idle_seconds: float = 300.0) -> int:',
        skeletonSignature: 'FOR_FILTER_RET',
        blocks: [
          ['cutoff = time.monotonic() - idle_seconds', 'stale = [k for k, ts in self._updated.items() if ts < cutoff]'],
          ['for k in stale:', '    self._updated.pop(k, None)', '    self._tokens.pop(k, None)']
        ],
        closingBlock: ['return len(stale)']
      },
      {
        name: 'summary',
        signature: 'def summary(self) -> dict:',
        skeletonSignature: 'DICT_AGG_RET',
        blocks: [
          ['result = {"tracked_keys": len(self._tokens), "rejected": self._rejected}']
        ],
        closingBlock: ['return result']
      }
    ]
  },
  {
    domainId: 'state_machine',
    imports: [
      'from typing import Dict, List, Set, Tuple'
    ],
    constants: ['INITIAL_STATE = "idle"'],
    className: 'StateMachine',
    methods: [
      {
        name: '__init__',
        signature: 'def __init__(self, initial: str = INITIAL_STATE) -> None:',
        skeletonSignature: 'INIT_FIELDS',
        blocks: [
          ['self._state = initial', 'self._transitions: Dict[str, Set[str]] = {}'],
          ['self._log: List[Tuple[str, str]] = []']
        ],
        closingBlock: ['self._version = 1']
      },
      {
        name: 'register_edge',
        signature: 'def register_edge(self, src: str, dst: str) -> int:',
        skeletonSignature: 'IF_GUARD_RET',
        blocks: [
          ['if not src or not dst:', '    raise ValueError("States must be non-empty")'],
          ['targets = self._transitions.setdefault(src, set())', 'targets.add(dst)']
        ],
        closingBlock: ['return len(targets)']
      },
      {
        name: 'transition',
        signature: 'def transition(self, target: str) -> bool:',
        skeletonSignature: 'TRY_EXCEPT_LOG_RET',
        blocks: [
          ['allowed = self._transitions.get(self._state, set())', 'if target not in allowed:', '    return False'],
          ['self._log.append((self._state, target))', 'self._state = target', 'self._version += 1']
        ],
        closingBlock: ['return True']
      },
      {
        name: 'reachable_states',
        signature: 'def reachable_states(self) -> List[str]:',
        skeletonSignature: 'SORT_SLICE_RET',
        blocks: [
          ['candidates = sorted(self._transitions.get(self._state, set()))']
        ],
        closingBlock: ['return candidates']
      }
    ]
  }
];

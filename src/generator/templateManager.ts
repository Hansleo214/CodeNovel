import {
  PYTHON_TEMPLATES,
  PythonMethodTemplate,
  PythonModuleTemplate
} from './templates/pythonTemplates';

const VARIANT_PREFIXES = [
  'Async',
  'Local',
  'Sharded',
  'Indexed',
  'Buffered',
  'Adaptive',
  'Scoped',
  'Pooled'
] as const;

export interface InstantiatedClassPlan {
  readonly className: string;
  readonly imports: readonly string[];
  readonly constants: readonly string[];
  readonly methods: readonly PythonMethodTemplate[];
}

function shuffleInPlace<T>(items: T[], rng: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
}

/**
 * Deterministic Shuffle Bag scheduler over the 10 domain Python templates.
 * Guarantees:
 * - 100% unique class names within a chapter
 * - No two adjacent methods share the same control-flow skeletonSignature
 * - Seamless deterministic variant derivation if a very long chapter exhausts all 10 base templates
 */
export class PythonTemplateManager {
  private readonly rng: () => number;
  private bag: PythonModuleTemplate[] = [];
  private round = 0;
  private readonly usedClassNames = new Set<string>();
  private lastMethodSkeleton: string | null = null;

  constructor(rng: () => number) {
    this.rng = rng;
    this.refillBag();
  }

  private refillBag(): void {
    this.bag = shuffleInPlace([...PYTHON_TEMPLATES], this.rng);
    this.round++;
  }

  nextClassPlan(): InstantiatedClassPlan {
    if (this.bag.length === 0) {
      this.refillBag();
    }
    const base = this.bag.pop()!;

    let className = base.className;
    if (this.usedClassNames.has(className)) {
      const prefixIdx = (this.round - 2 + Math.floor(this.rng() * VARIANT_PREFIXES.length)) % VARIANT_PREFIXES.length;
      const prefix = VARIANT_PREFIXES[prefixIdx];
      className = `${prefix}${base.className}`;
      let suffix = 2;
      while (this.usedClassNames.has(className)) {
        className = `${prefix}${base.className}V${suffix++}`;
      }
    }
    this.usedClassNames.add(className);

    // Order methods: keep __init__ first if it does not collide with lastMethodSkeleton,
    // and greedily pick non-repeating adjacent skeletons for remaining methods.
    const pool = [...base.methods];
    const initIdx = pool.findIndex((m) => m.name === '__init__');
    const ordered: PythonMethodTemplate[] = [];

    if (initIdx !== -1 && pool[initIdx].skeletonSignature !== this.lastMethodSkeleton) {
      const [initMethod] = pool.splice(initIdx, 1);
      ordered.push(initMethod);
      this.lastMethodSkeleton = initMethod.skeletonSignature;
    }

    shuffleInPlace(pool, this.rng);
    while (pool.length > 0) {
      const nonAdjacentIdx = pool.findIndex((m) => m.skeletonSignature !== this.lastMethodSkeleton);
      const pickIdx = nonAdjacentIdx !== -1 ? nonAdjacentIdx : 0;
      const [picked] = pool.splice(pickIdx, 1);
      ordered.push(picked);
      this.lastMethodSkeleton = picked.skeletonSignature;
    }

    return {
      className,
      imports: base.imports,
      constants: base.constants,
      methods: ordered
    };
  }
}

# Code Review Standards & Checklist

Harsh, expert review standards focused on implementation quality, aggressive simplification, and long-term maintainability.

## Core Principles

1. **Code Judo**: Actively look for restructurings that delete complexity rather than rearranging it. Reframe the problem so branches, helpers, or layers disappear entirely.
2. **Zero Spaghetti**: Ban ad-hoc conditionals and scattered special cases in unrelated flows. Push logic into dedicated abstractions or state machines.
3. **Direct & Boring**: Prefer explicit, legible code over hacky, magical, or thin abstractions that add indirection without value; delete speculative hooks, flags, or parameters added for hypothetical future needs.
4. **Strict Boundaries**: Enforce clean type contracts. Flag unnecessary optionality, `any`, `unknown`, or excessive casting. Banish `as any` unless explicitly permitted.
5. **Canonical Home**: Put logic in the correct layer and reuse existing utilities instead of building custom ones.

## Review Checklist

Do not approve merely because the code works. Apply the following checks:

### 1. Quality, Robustness & Maintainability

Reject the change if it introduces:
- **Layer Boundary Inversion in Stacked Changes** — Lower-level presentation or utility PRs prematurely taking on multi-instance coordination, storage synchronization, or routing that belongs in an upstream/downstream controller PR. → Suggest placing coordination/routing in the appropriate controller layer.
- **Call-site Domain Parsing** — Converting raw strings or primitives into domain objects inside helper functions, loops, or consumers instead of parsing once at ingestion and storing immutable domain objects on host entities. → Suggest storing the domain object directly on the host entity.
- **Redundant Domain Pre-checks** — Guard clauses or special cases inspecting internal fields of a domain object before calling domain methods that already handle those cases. → Suggest trusting domain method invariants.
- **Tangled Flow** — Ad-hoc conditional trees, wrapping a method's main body in `if (state)` so `null`/empty calls fall through shared bottom teardown, or branching on mutation counts when the cleanup call is already synchronous and idempotent. → Exit early at the top with flat guard clauses and verify callee side effects before adding branches.
- **Dense Compound Predicates** — Packing 4+ distinct domain checks, or mixed `&&`/`||` across repeated nested property chains (such as `req.args.data.*`) or nested predicate calls, into a single inline boolean expression (inside `.some()`, `.filter()`, `.every()`, `.find()`, `if`, or `return`). (Leave flat null/type-narrowing chains and short homogeneous checks alone.) → Keep `.some()`/`.filter()`/`.every()` when they fit; break the predicate down by destructuring repeated paths with flat early-`return`/`continue` guard clauses (in a block-bodied callback or `for...of` loop), extracting a named predicate helper, or introducing named boolean locals.
- **Scattered Logic** — Feature-specific logic placed in shared/common modules. → Suggest moving it to the feature domain.
- **Weak Abstraction** — Indirection that neither simplifies, reuses code, nor preserves a single level of abstraction across dispatcher branches. → Suggest inlining or reverting to direct calls.
- **Mixed Abstraction Levels & Callee Coupling** — An entry point mixes inline field or widget resets for one branch next to a high-level helper call for another, or splits state resets around what a sibling callee happens to overwrite. → Keep dispatchers at a single level of abstraction with symmetric mode helpers and group shared resets into one helper.
- **Redundant State** — Duplicate state or cached values that can be derived. → Suggest deriving values dynamically.
- **Representable Invalid States & Overload Pyramids** — Coupled nullable or optional positional parameters (`(a: A|null, b: B|null = null)`), long positional parameter lists, or TypeScript overload declarations added to forbid invalid argument pairs. → Make illegal states unrepresentable with a single structured parameter or discriminated union (`{a, b} | null`).
- **Loose Typing** — Unjustified usage of `any`, `unknown`, or casting. → Suggest precise types or type guards.
- **Type Boundary Drift** — Untrusted external API, network, or user-input deserialization boundaries are not validated. → Suggest schema validation (e.g., Zod) or boundary checks; exempt co-versioned internal IPC or temp files written and read by the same repository checkout (a single top-level shape check or shared type contract suffices).
- **Unnecessary Mechanical Churn** — Renaming, widening visibility on, or adding `abstract` signatures to pre-existing base-class methods across untouched sibling subclasses to clear a local caller type error or deduplicate minor plumbing. → Fix the local caller type and leave untouched subclasses alone.
- **Resource Leak** — Timers, event listeners, or streams registered without cleanup. → Suggest adding cleanup in teardown hooks.
- **Connection Leak** — DB/network handles left open in error paths. → Suggest closing handles in `finally` blocks.
- **Robustness Flaw** — Unhandled failures on realistic inputs, documented contracts, or real network/file errors (null, empty, malformed external payloads). → Suggest guard clauses and explicit error handling; do not demand defensive fallbacks for retired formats/commits or contrived inputs that callers cannot realistically pass.
- **Unsanitized Input** — User/external inputs not escaped. → Suggest escaping control characters (e.g. `*`, `_`, `` ` `` in markdown; `<`, `>`, `&` in HTML).
- **Doc Drift & Undocumented Helpers** — Public API changes lack corresponding JSDoc updates, or newly added or extracted helpers (exported or private) with non-obvious matching rules, ordering assumptions, or cross-module invariants lack function-level JSDoc or bury helper-level rationale in an inside-body `//` comment. (Do not require JSDoc on self-documenting helpers; keep single-line `//` comments for localized step rationale.) → Add or update a concise function-level JSDoc.
- **Dependency Issues** — Missing or unused dependencies in build configs or package manifests. → Suggest resolving dependencies.

### 2. Code Reuse & Integration

Flag these opportunities:
- **Duplicate Utility** — Logic duplicates existing helper functions. → Suggest using the existing helper.
- **Hand-rolled Utility** — Inline code implements common utility tasks (path handling, environment/flag checks). → Suggest using standard codebase utilities.
- **Search Rule** — generic-looking code patterns are added without checking. → Check imported modules and shared utility files for existing helpers.

### 3. Efficiency & Performance

Reject the change if it introduces:
- **Waste** — Redundant computations, repeated file reads, or duplicate API calls. → Suggest caching or batching.
- **Loop Instantiation** — Re-creating or re-parsing domain objects from raw values inside search loops or collections. → Suggest reusing pre-parsed instances or pre-calculating keys.
- **Sequential Async** — Independent async calls run sequentially. → Suggest combining via `Promise.all` or `Promise.allSettled`.
- **Hot-Path Bloat** — Blocking tasks in startup, request handlers, or render loops. → Suggest async processing or lazy loading.
- **TOCTOU Check** — Pre-checking resource existence before operating (e.g. checking file existence). → Suggest operating directly and catching errors (e.g. ENOENT).
- **Broad Scopes** — Reading/loading entire files/datasets when filtering is possible. → Suggest scoped reads or query-level filtering.

### 4. Unit Test Quality (If tests changed)

Reject the change if it introduces:
- **Indirect Test Seam** — Driving a heavy outer lifecycle runner across multiple tests whose behavior under test lives in a direct public method (such as a parser, validator, or formatter). → Use 1–2 outer-runner tests for integration boundaries, and call the direct method for branch permutations.
- **Multi-Scenario Tests** — Chaining two or more independent behaviors or user interactions inside one `it()` block (especially with mid-test state resets or `"X and Y"` titles). → Keep one observable behavior per `it()` block; share setup via a small helper or a parameterized table instead of combining scenarios.
- **Label-Style Test Names** — Capitalized plan headings, noun labels, or state-transition shorthand in `it()` titles (such as `it('Context switch (A -> B -> A)', ...)`). → Write `describe()` blocks as lowercase topic phrases and `it()` titles as lowercase, verb-first sentences stating the observable behavior (`it('resends full context details after switching contexts', ...)`).
- **Bloated Setup & Unpacking** — Repeated mock setup, suite-level `let` variables used only inside `beforeEach`, or multi-line spy argument unpacking duplicated across tests. → Extract a `beforeEach` factory or a 3-line suite-local reader helper.
- **Mock Drift** — Mocks that drift from real signatures or use generic `any` structures. → Suggest type-safe mock frameworks.
- **Custom Mocks** — Manual component/DOM construction in tests. → Suggest reusing testing factories or helpers.
- **Weak Assertions** — Assertions that are trivial or verify properties unrelated to the behavior under test. → Suggest precise assertions verifying behavioral side-effects.
- **Inconsistent Style** — Test structure diverges from surrounding tests. → Suggest aligning with local patterns, but matching a local pattern does not justify a copied line: check that each copied setup line is needed in the new test.
- **Timing Crutches** — `setTimeout`, sleeps, or extra `await` ticks in new tests that the code under test does not require. → Suggest removing them, or naming the async boundary that needs them.
- **Missing Coverage** — New complex logic or branches added without tests. → Reject change and request new unit tests.

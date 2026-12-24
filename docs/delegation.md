# Delegation

The orchestrator does the work itself and delegates only at the gates below.

## Mandatory Gates (blocking)

Triggers are objective and measurable — no self-assessment required.

| Trigger (objective)                   | Delegate to           | Context to pass                       |
| ------------------------------------- | --------------------- | ------------------------------------- |
| Change touches ≥3 directories         | Architecture analysis | Changed paths, `docs/architecture.md` |
| Any migration file change             | Analysis agent        | Migration file, current schema        |
| Same product-code failure persists x2 | Deep investigation    | Error context, what was tried         |

Independent review runs once per pull request, not per commit.

## Escalation

| Trigger                        | Action                                                                                                   |
| ------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Same product-code failure x2   | Pause — delegate deep investigation                                                                      |
| Design decision with tradeoffs | Report both options to user, do not choose                                                               |
| CF Workers API uncertainty     | Check `@cloudflare/workers-types` + verify with `bun run typecheck` and `bun run lint` before proceeding |

## Context Manifests

### Architecture Analysis Agent

**Purpose:** Analyze cross-cutting changes before implementation.

**Required context:**

- List of directories/files to be changed
- `docs/architecture.md`
- `docs/conventions.md`
- Proposed change description

**Expected output:** Impact analysis — what layers are affected, what invariants are at risk, recommended approach.

## Applying Sub-Agent Output

- **Structural fix** (typo, wrong import) → apply in current cycle
- **Behavioral change** → add to `backlog.md`, never apply directly
- **Contradicts design doc** → report both options to user, do not choose

# SDLC workflow — how changes happen here

The process every change follows, in order. It is gated: two hard stops
where work waits for the owner, and landing is never assumed.

## 0. Always branch first

Create a branch off `main` before ANY change — no edits on `main`, ever.
One branch per task/feature (`feature/<topic>`, `fix/<topic>`). Docs and
config changes included.

## 1. Brainstorming (superpowers)

Before any creative work — features, components, behavior changes, new
projects — run the superpowers **brainstorming** skill: understand what the
owner wants and why, explore the code first, lay out real approaches with
trade-offs, get the owner to pick one.

## 2. Spec (design doc)

Write the design doc to `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md`
(git-ignored — kept local, not committed): intent, why, goals / non-goals / anti-goals,
constraints, approaches considered (and why the rejected ones lose), the
decisions made (owner's and the agent's flagged calls), and what's left to
the builder. Have a fresh reviewer (builder check) read it once; fold real
findings back in.

## 3. HARD STOP — spec approval

**Nothing gets built until the owner explicitly approves the design doc.**
This gate is absolute: no scaffolding, no dependencies, no "just starting
the easy parts". A spike the owner approved is the only exception, and
keeping its output is a new request through the same gate.

## 4. Plan

After approval, write the implementation plan
(`docs/superpowers/plans/YYYY-MM-DD-<topic>.md`) via the superpowers
**writing-plans** skill: bite-sized tasks, exact files/interfaces/tests,
RED-GREEN step order, per-task commits. Self-review it against the spec.
The owner picks the execution mode (subagent-driven or native/inline).

## 5. Execute with TDD

Run the plan via the superpowers **executing-plans** /
**subagent-driven-development** skills:

- **TDD always**: write the failing test, watch it fail, minimal code to
  green, refactor. No production code without a test that failed first
  (config/doc-only steps excepted).
- Suite green after every task; run the full suite, not just the new file.
- Commit per task with plan-said messages; record deviations as explicit
  rulings in the execution ledger, never silently.
- Config-like steps (styling parity, docs) verify by their stated check
  (build, screenshot, computed styles) instead of unit tests.

## 6. Final review

After the last task: a **fresh reviewer** (new context, strongest available
model) reviews the whole branch against spec + plan. Re-grade its findings
by real-world effect; fix Critical/Important in ONE pass (each fix
RED→GREEN, suite green); defer Minors to the owner with the final report.

## 7. HARD STOP — finishing

**Never merge, push, or publish on your own.** When work is complete and
verified, present the finishing options (squash-merge locally / push + PR /
keep branch) and wait for the owner's choice.

## 8. Merge = squash, only after explicit approval

Landing is **always a squash merge** — the per-task commits stay on the
branch, `main` gets one commit per landing. There is no merge option that
keeps per-task commits. The squash happens **only** on the owner's
explicit, current approval at the finish gate — a past approval does not
carry over. Fixup/rewrite beyond the landing squash is not part of the
flow.

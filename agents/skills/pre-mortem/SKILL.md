---
name: pre-mortem
description: Stress-test a proposed decision, architecture, design doc, or implementation plan by assuming it failed 6 months from now. Use when the user asks for a pre-mortem, asks what could go wrong with a proposal or plan, or wants to poke holes in a design before committing.
---

# Pre-Mortem

Stress-test a technical design, implementation plan, or architecture decision by assuming it is 6 months from now and the decision failed badly—using a fresh-context `pre-mortem` subagent free of conversational sunk-cost bias.

## Step 1: Assemble the Decision Brief

Identify the decision, architecture proposal, plan file, or change under consideration from the user's prompt or recent conversation context.

Build a tight, neutral, self-contained brief for the subagent containing:
- **Decision / Proposal**: What is being decided or built, and the stated goal.
- **Constraints & Context**: Known invariants, deadlines, dependencies, or alternatives already ruled out.
- **Target Artifacts / Code**: Exact file paths (plan file, target source and test files) or key excerpts from an issue/RFC thread. For code or implementation-plan pre-mortems, run 1–2 targeted `git grep -n` lookups first and pass only the narrowest file paths or line ranges for external callers and shared type contracts needed to verify the riskiest assumptions. Omit raw datasets, large unrelated config files, and long multi-axis audit checklists.

Do not prime the subagent with arguments defending the proposal.

*Completion criterion*: A neutral brief is ready with all target artifacts and, for code or plan reviews, exact caller and shared-contract file paths with line ranges.

## Step 2: Dispatch the `pre-mortem` Subagent

Invoke `pre-mortem` ({{#claude}}using the `Agent` tool with `subagent_type: "pre-mortem"`{{/claude}}{{#pi}}using the `subagent` tool with `agent: "pre-mortem"`{{/pi}}{{#antigravity}}using `invoke_subagent` with `TypeName: "pre-mortem"` and `Role: "Pre-Mortem Reviewer"`{{/antigravity}}) with the neutral brief from Step 1.

*Completion criterion*: The `pre-mortem` subagent returns `0–3` ranked failure points and `0–3` gate questions, or `"No material failure modes found."` (Null Action).

## Step 3: Verify & Filter Findings

Fact-check each failure point returned by the subagent against the live codebase, plan, or document context:
- Drop any finding based on a misread of the code or already handled by an explicit constraint.
- Attach exact symbol and file references where a failure point touches specific code.

*Completion criterion*: Every surviving failure point is verified against live code or decision context.

## Step 4: Present the Pre-Mortem & Gate Questions

Output the verified report directly in chat:

1. **Ranked Failure Points (`Likelihood × Impact`)**: If zero failure points survive Step 3 (or `pre-mortem` returned `"No material failure modes found."`), state that no material failure modes were found. Otherwise, list numbered items `1` through `N` (`N <= 3`), each with:
   - **Why it failed (6 months out)**: The concrete causal mechanism.
   - **How to reduce or falsify the risk now**: Specific design change, check, or pre-decision action.
2. **Gate Questions Before Moving Forward**: Numbered `Q1`–`QN` (`N <= 3`) covering unresolved unknowns or trade-offs to resolve before committing. Omit this section when zero gate questions remain.

When findings or gate questions exist, end with a prompt asking whether the user wants to address them inline or step through them using `/one-by-one`.

*Completion criterion*: Either the no-material-failure-modes verdict or `1–3` verified failure points, plus `0–3` gate questions, are presented inline in chat.

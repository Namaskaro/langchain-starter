# Repository Guidelines

## Project Structure & Module Organization
- `app/` hosts Next.js routes and UI flows; favor colocating route-specific components.
- `components/` exposes reusable UI primitives; document new props via JSDoc.
- `lib/` contains shared helpers and configuration; keep files focused and typed.
- `server/` holds LangChain graphs, MCP tooling, and persistence logic (`server/db/`, `server/langchain/`).
- `public/` stores static assets; reference with `/asset-name`.

## Build, Test & Development Commands
- `npm run dev` launches the Turbopack dev server at `http://localhost:3000`.
- `npm run build` performs a production Next.js build; run before raising a PR.
- `npm run start` serves the production build locally for smoke checks.
- `npm run lint` executes ESLint with the Next.js + TypeScript ruleset.
- `npm run db:generate | db:push | db:migrate` manage Drizzle schemas and migrations.
- `npm run mcp` boots the MCP inspector for agent backends.

## Coding Style & Naming Conventions
- TypeScript everywhere; maintain strict mode and avoid `any`.
- Use 2-space indentation for TS/JS/JSON and Tailwind-first styling in JSX.
- Components and hooks: `PascalCase`; utility modules: `kebab-case`.
- Rely on ESLint auto-fix; enable format-on-save in your editor.

## Testing Guidelines
- Add unit tests alongside source as `*.test.ts(x)` using the project's preferred runner; include manual repro steps when automation is missing.
- Cover new LangGraph nodes with scenario tests that exercise tool routing.
- For database changes, include seed or migration verification steps in the PR description.

## Commit & Pull Request Guidelines
- Follow imperative, short subjects (e.g., `feat: add task router edge`); group related changes.
- PRs must state the problem, the solution, validation steps, and link to any issues.
- Attach screenshots or console excerpts for UI or agent-behavior changes.

## Agent Autonomy & Conversation Handling
- Model decision logic as LangGraph nodes/edges (e.g., `classify_intent`, `pick_tool`, `final_answer`) so the agent selects tools without manual prompts.
- Persist short-term memory in the graph state (`recent_intent`, `pending_clarification`) and expire it when the user goal resolves.
- When user intent is unclear ("chto s moim zakazom?" / "where is my order?" without an ID), ask for the order number; if the user still does not provide it, reply that you cannot proceed without the ID and add: "Izvinite, ya tolko uchus".
- After each tool call, evaluate whether the response answers the user's question; if uncertain, trigger a verification branch to confirm details or send a clarifying follow-up.
- When no records are found or data is stale, apologize, explain the limitation, and suggest the next actionable step (e.g., contact support or retry later).

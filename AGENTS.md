# Repository Guidelines

## Project Structure & Module Organization
- `index.html` hosts the application shell, layout, and wiring for screen containers.
- `app.js` contains all client-side logic: data loading, mode routing, user progress storage, and UI behaviors.
- `style.css` defines the design system, responsive layout rules, and mode-specific styling.
- `images/` stores static assets referenced by the UI.
- `vvk-2018-data.js` exposes the primary VVK question bank via a global variable. Avoid editing it directly unless updating source data.

## Build, Test, and Development Commands
- `python3 -m http.server 8080` — serves the app locally from the repository root; required to load JSON/JS assets without CORS issues.
- `npm install -g serve && serve .` — alternative static server that enables HTTPS/HTTP testing.
- `npx prettier --check app.js style.css` — optional format sanity check if you have Prettier available.

## Coding Style & Naming Conventions
- JavaScript: use `const`/`let`, arrow functions for callbacks, and guard clauses for early returns. Follow existing logging style (`console.log`) for traceability.
- DOM identifiers follow kebab-case (`study-next`), while JS helpers use camelCase (`displayStudyQuestion`).
- CSS classes prefer BEM-inspired patterns (`question-card`, `option-item--checkbox`). Maintain existing custom property usage for colors and spacing.
- Comments should justify non-obvious logic; avoid narrating straightforward code.

## Testing Guidelines
- No automated test suite is present; perform manual verification in each mode (Учёба, Тренировка, Экзамен, etc.) before submitting.
- When altering data loading or persistence, inspect `localStorage` and `sessionStorage` in DevTools to confirm migrations work.
- Document manual test steps in the pull request if functionality spans multiple screens or keyboard shortcuts.

## Commit & Pull Request Guidelines
- Commits should be atomic, use imperative mood (`Add study navigation arrows`), and reference issues where applicable.
- Rebase before opening a PR to avoid merge commits in history.
- Pull requests must include: summary of changes, affected modes/screens, manual test evidence (bulleted), and any screenshots/GIFs for UI shifts.
- Highlight backward-incompatible data updates and include recovery instructions (e.g., clearing `localStorage`) when needed.

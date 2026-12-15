---

# Contributing to Portabase

Thank you for considering contributing to **Portabase!** 🎉 Contributions help make this project better for everyone.

Please take a moment to review this guide. It will help you understand how to contribute effectively.

Using an AI coding assistant? It reads [AGENTS.md](../AGENTS.md), which holds the same rules in a form written for it.

---

## Table of Contents

1. [How to Get Started](#how-to-get-started)
2. [Reporting Issues](#reporting-issues)
3. [Submitting Changes](#submitting-changes)
4. [Code Style Guidelines](#code-style-guidelines)
5. [E2E Tests](#e2e-tests)
6. [Pull Request Process](#pull-request-process)
7. [Community Guidelines](#community-guidelines)

---

## How to Get Started

1. **Fork the repository**  
   Click the "Fork" button at the top-right corner of this repository.

2. **Clone the repository**
   ```bash
   git clone https://github.com/Portabase/portabase
   ```

3. **Set up the development environment**  
   Follow https://portabase.io/docs/contributing#dashboard-development to install dependencies, configure `.env` and start the dev services.

4. **Create a branch**  
   Branch from `dev`, prefixed with the change type (`feat/`, `fix/`, `docs/`…).
   ```bash
   git switch -c feat/<short-name> dev
   ```

---

## Reporting Issues

If you encounter a bug or have a suggestion for improvement, follow these steps:

1. **Check existing issues** to avoid duplicates.
2. **Open a new issue** if needed:
    - Provide a clear and descriptive title.
    - Describe the issue with steps to reproduce it (if applicable).
    - Include relevant logs, screenshots, or code snippets.

---

## Submitting Changes

1. **Ensure your branch is up to date**
   ```bash
   git pull origin dev
   ```

2. **Write Conventional Commits**  
   One line, `type(scope): summary`, in the imperative. Release notes and version numbers are generated from them (`feat` → minor, `fix` → patch, `!` → major), so mark a commit as breaking only when it is.
   ```
   feat(storage): add SMB storage
   fix(database): keep the backup method when editing a source
   ```

3. **Push your branch**
   ```bash
   git push origin feat/<short-name>
   ```

4. **Open a Pull Request (PR)**  
   Go to the repository on GitHub and click "New Pull Request."

---

## Code Style Guidelines

- `pnpm lint` (Biome) and `pnpm exec tsc --noEmit` must not report more errors than on `dev`. `next build` ignores type errors, so a green build is not enough.
- Reuse existing helpers, components and patterns before adding new ones, and keep the change as small as the fix allows.
- Use descriptive names instead of explanatory comments; explain the why in the pull request.

---

## E2E Tests

E2E tests now live in a dedicated repository: [Portabase/e2e-tests](https://github.com/Portabase/e2e-tests).

If your contribution needs corresponding end-to-end test coverage, add it there instead of this repo.

---

## Pull Request Process

1. Open the pull request against `dev`.
2. Ensure your code passes the checks listed in [Code Style Guidelines](#code-style-guidelines).
3. Use a Conventional Commit title that says what changes, and fill the pull request template, including "AI assistance" (mandatory: say whether and how an AI assistant was used). Describe why, what changes, before / after, risk, and how you checked it. If the change needs work in another Portabase repository (agent, dashboard, CLI, documentation, e2e-tests), list it under "Cross-repo impact".
4. Reference any related issues (e.g., `Closes #123`).
5. Wait for a review from a maintainer.

---

## Community Guidelines

- Be respectful and inclusive to all contributors.
- Follow the [Code of Conduct](CODE_OF_CONDUCT.md).
- Feel free to ask questions if you’re unsure about something.

---

Thank you for contributing! 🙌

---

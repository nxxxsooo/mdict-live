# React + Vite

## Workspace browser tests

With Node.js 22.12+ and Google Chrome installed, run `npm ci` and `npm run test:e2e` from `website/`. The suite starts a local Vite server and runs Chrome headlessly over CDP with a temporary profile. Set `CHROME_BIN` if Chrome is installed somewhere other than the standard macOS or Linux location.

All four cases run with synthetic dictionary data by default. To exercise a local sanitized OALD entry in the complex-corpus case, run:

```sh
MDICT_REAL_ENTRY_HTML=/path/to/entry.html npm run test:e2e -- -t 'complex corpus fixture'
```

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Babel](https://babeljs.io/) (or [oxc](https://oxc.rs) when used in [rolldown-vite](https://vite.dev/guide/rolldown)) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.

// Flat config kept explicit because eslint-config-next 16.3 is not compatible
// with ESLint 10 yet.
import tseslint from "@typescript-eslint/eslint-plugin";
import tsparser from "@typescript-eslint/parser";
import reactHooks from "eslint-plugin-react-hooks";

// components rely on React Compiler for memoisation, so anything that makes it
// skip a component is an error. `todo` covers syntax compiler 1.0 can't compile
// yet, such as try/finally inside a component
const reactCompilerRules = {
  ...reactHooks.configs.recommended.rules,
  "react-hooks/todo": "error",
  // a lint-only rule that does not stop compilation; the existing loading-state
  // resets in effects are left as they are
  "react-hooks/set-state-in-effect": "off",
};

// files already past the cap, held at their size on 2026-11-22 so they can only
// shrink. lower or delete an entry when a file is split
const oversizedFiles = {
  "src/components/study-map/study-flow.tsx": 1267,
  "src/components/study-map/study-exams.tsx": 1166,
  "src/lib/public/agent-openapi.ts": 1124,
  "src/lib/marker/serverless.ts": 893,
  "src/lib/study-map/generation.ts": 876,
  "src/lib/canvas/import-discovery.ts": 874,
  "src/lib/study-map/repository.ts": 874,
  "src/lib/study-map/flow.ts": 868,
  "src/components/editor/milkdown-write-editor.tsx": 843,
  "src/components/notes/mobile-library.tsx": 824,
  "src/components/study-map/study-inspector.tsx": 816,
  "src/lib/notes/storage/note-lifecycle.ts": 809,
};

// shared by every TypeScript file. a later block that sets no-restricted-syntax
// replaces this list, so it spreads it back in
const restrictedSyntax = [
  {
    // postgres.js binds a string cast straight to jsonb as a JSON string,
    // which double-encodes JSON.stringify output
    selector: "TaggedTemplateExpression TemplateElement[value.raw=/^\\s*::jsonb/]",
    message: "Bind JSON as ${JSON.stringify(value)}::text::jsonb so it is stored as an object, not a string.",
  },
  {
    // production logs keep the message, so it must be a code constant. ids and
    // names go in metadata, where only the safe fields in logger.ts survive
    selector: "CallExpression[callee.object.name='logger'][callee.property.name=/^(error|warn|info|debug)$/][arguments.0.type!='Literal']",
    message: "Log a fixed string message and pass context as metadata, e.g. logger.error(\"import failed\", { jobId, error }).",
  },
  {
    // the Android WebView reports no bottom inset, so the shell injects its
    // own and --safe-bottom takes whichever is larger
    selector: "Literal[value=/safe-area-inset-bottom/], TemplateElement[value.raw=/safe-area-inset-bottom/]",
    message: "Use var(--safe-bottom), which includes the Android shell's gesture-bar inset.",
  },
];

// app code has one copy of each small guard. scripts and canvas-mcp can't import @/ paths
const sharedHelperSyntax = [
  {
    selector: "FunctionDeclaration[id.name=/^is(Record|Object)$/], VariableDeclarator[id.name=/^is(Record|Object)$/]",
    message: "Import isRecord from @/lib/utils/is-record instead of defining another copy.",
  },
];

export default [
  {
    ignores: [
      "node_modules/**",
      "apps/mobile/node_modules/**",
      "apps/mobile/android/**",
      "apps/mobile/dist/**",
      "apps/mobile/.expo/**",
      ".next/**",
      "out/**",
      "build/**",
      "coverage/**",
      "coverage-final.json",
      "lcov.info",
      "next-env.d.ts",
      ".archive/**",
      "public/**",
      ".worktrees/**",
      ".claude/**",
      ".unlighthouse/**",
      ".lighthouseci/**",
      "infra/**/dist/**",
    ],
  },
  {
    files: ["**/*.{js,jsx,mjs,cjs}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
    },
    plugins: {
      "react-hooks": reactHooks,
    },
    rules: {
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", destructuredArrayIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }],
      "no-console": "off",
      ...reactCompilerRules,
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      parser: tsparser,
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
    },
    plugins: {
      "@typescript-eslint": tseslint,
      "react-hooks": reactHooks,
    },
    rules: {
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", destructuredArrayIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "error",
      "no-restricted-syntax": ["error", ...restrictedSyntax],
      "no-console": "off",
      ...reactCompilerRules,
    },
  },
  {
    // big files are where agents and reviewers lose the thread, so new code
    // splits along a seam before it gets here. tests are left out on purpose
    files: ["src/**/*.{ts,tsx}", "apps/**/*.{ts,tsx}"],
    ignores: ["src/__tests__/**", "**/*.test.{ts,tsx}"],
    rules: {
      "max-lines": ["error", { max: 800, skipBlankLines: true, skipComments: true }],
    },
  },
  ...Object.entries(oversizedFiles).map(([file, max]) => ({
    files: [file],
    rules: {
      "max-lines": ["error", { max, skipBlankLines: true, skipComments: true }],
    },
  })),
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/canvas-mcp/**", "src/lib/utils/is-record.ts"],
    rules: {
      "no-restricted-syntax": ["error", ...restrictedSyntax, ...sharedHelperSyntax],
    },
  },
  {
    // src/lib modules are imported from the file that owns the symbol, never a barrel
    files: ["src/lib/**/index.{ts,tsx}"],
    ignores: ["src/lib/canvas-mcp/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...restrictedSyntax,
        ...sharedHelperSyntax,
        {
          selector: "ExportAllDeclaration, ExportNamedDeclaration[source]",
          message: "Don't add an index.ts barrel. Import from the file that defines the symbol.",
        },
      ],
    },
  },
  {
    // the Expo app does not run React Compiler, so its try/finally is fine
    files: ["apps/mobile/**/*.{ts,tsx}"],
    rules: {
      "react-hooks/todo": "off",
    },
  },
  {
    // App and operational TypeScript use bundler-style, extensionless local imports.
    // Canvas MCP is a separately compiled NodeNext package, where `.js` specifiers are
    // required to describe emitted ESM files.
    files: ["src/**/*.{ts,tsx}", "scripts/**/*.{ts,tsx}", "tests/**/*.{ts,tsx}"],
    ignores: ["src/lib/canvas-mcp/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(?:@/|\\.{1,2}/).*\\.(?:js|jsx)$",
              message: "Use an extensionless specifier for first-party TypeScript modules.",
            },
          ],
        },
      ],
    },
  },
];

import js from "@eslint/js";
import jsxA11y from "eslint-plugin-jsx-a11y";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

export default [
  {
    ignores: [
      "build/**",
      "node_modules/**",
      ".react-router/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  js.configs.recommended,
  {
    files: ["**/*.{js,jsx}"],
    plugins: {
      react,
      "react-hooks": reactHooks,
      "jsx-a11y": jsxA11y,
    },
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    settings: {
      react: { version: "detect" },
    },
    rules: {
      ...react.configs.recommended.rules,
      ...react.configs["jsx-runtime"].rules,
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.configs.recommended.rules,
      "react/prop-types": "off",
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    files: [
      "src/components/**/*.{js,jsx}",
      "src/contexts/**/*.{js,jsx}",
      "src/utils/**/*.{js,jsx}",
      "src/localization/**/*.{js,jsx}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["*serverApiClient*", "**/serverApiClient*"],
              message:
                "serverApiClient is server-only and must never be imported in browser layers.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/components/**/*.{js,jsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "*serverApiClient*",
                "**/contexts/*",
                "**/services/*",
                "**/route-modules/*",
                "**/app/*",
              ],
              message:
                "Shared components must not import contexts, services, route-modules, or app internals.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/localization/**/*.{js,jsx}", "src/utils/**/*.{js,jsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "*serverApiClient*",
                "**/components/*",
                "**/contexts/*",
                "**/services/*",
                "**/route-modules/*",
                "**/app/*",
              ],
              message:
                "Localization and utility modules must not import upward application layers.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["tests/**/*.{js,jsx}"],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
        describe: "readonly",
        it: "readonly",
        test: "readonly",
        expect: "readonly",
        beforeAll: "readonly",
        afterAll: "readonly",
        beforeEach: "readonly",
        afterEach: "readonly",
        vi: "readonly",
      },
    },
  },
];

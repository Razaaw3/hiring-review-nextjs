import js from "@eslint/js";
import hooks from "eslint-plugin-react-hooks";
import globals from "globals";
import ts from "typescript-eslint";

export default ts.config(js.configs.recommended, ts.configs.recommended, hooks.configs.flat.recommended, {
  languageOptions: { globals: { ...globals.browser, ...globals.node } },
  rules: { eqeqeq: "error", "prefer-const": "error" },
});

import dms from "@antelopejs/dms-eslint-plugin";
import tsParser from "@typescript-eslint/parser";

export default [
  { ignores: ["dist/**", "src/demo-site/**"] },
  { files: ["**/*.ts"], languageOptions: { parser: tsParser } },
  ...dms.configs.recommended,
  { settings: { dms: { variables: ["--demo-*"] } } },
];

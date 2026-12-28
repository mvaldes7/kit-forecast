import ts from "typescript";
import { dirname, resolve } from "node:path";

/**
 * Reproduce Vercel's Node function typecheck.
 *
 * `@vercel/node` reads the nearest root `tsconfig.json`. When that file omits
 * `compilerOptions.module`, Vercel forces `module: NodeNext` and `strict: false`.
 * Boolean discriminants such as `ok: true | false` then stop narrowing, which is
 * how deployment dpl_6ww2QUf4VuYuMctnYbBuEMEbKw7f reported TS2339 errors that
 * local `tsc -b` (strict project references) did not catch.
 */
const configFileName = resolve("tsconfig.json");
const read = ts.readConfigFile(configFileName, ts.sys.readFile);
if (read.error) {
  console.error(ts.flattenDiagnosticMessageText(read.error.messageText, "\n"));
  process.exit(1);
}

const config = read.config;
config.files = [];
config.include = [];
config.compilerOptions = Object.assign({}, config.compilerOptions);

if (config.compilerOptions.module === undefined) {
  config.compilerOptions.module = "NodeNext";
  config.compilerOptions.moduleResolution = "NodeNext";
  config.compilerOptions.strict = false;
}
if (config.compilerOptions.target === undefined) {
  config.compilerOptions.target = "ES2021";
}
if (config.compilerOptions.esModuleInterop === undefined) {
  config.compilerOptions.esModuleInterop = true;
}

if (config.compilerOptions.strict !== true) {
  console.error(
    "Vercel function typecheck would run without strict: true. Set compilerOptions.module and strict on the root tsconfig.json so Vercel does not force strict: false."
  );
  process.exit(1);
}

const parsed = ts.parseJsonConfigFileContent(
  config,
  ts.sys,
  dirname(configFileName),
  undefined,
  configFileName
);

const program = ts.createProgram(["api/extract-study.ts"], {
  ...parsed.options,
  noEmit: true,
  skipLibCheck: true,
  allowJs: true,
});

const diagnostics = ts
  .getPreEmitDiagnostics(program)
  .filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);

if (diagnostics.length > 0) {
  for (const diagnostic of diagnostics) {
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
    if (diagnostic.file && diagnostic.start != null) {
      const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
      console.error(
        `${diagnostic.file.fileName}(${line + 1},${character + 1}): error TS${diagnostic.code}: ${message}`
      );
    } else {
      console.error(`error TS${diagnostic.code}: ${message}`);
    }
  }
  process.exit(1);
}

console.log("Verified Vercel-style Node function typecheck for api/extract-study.ts.");

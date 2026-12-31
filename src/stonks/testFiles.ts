/** Lists the extensions counted as code. Docs, data, translations, snapshots and SQL (mostly migrations) are left out, tests' own included. */
const CODE_EXTENSIONS = new Set((
  "ts tsx mts cts js jsx mjs cjs vue svelte astro css scss sass less html cshtml razor "
  + "cs fs vb java kt kts scala groovy clj go rs c h cc cpp cxx hpp hh m mm swift dart zig "
  + "py rb php pl lua r jl ex exs erl hs ml elm sh bash ps1 psm1"
).split(" "));

/** Holds the extensions only tests have: Perl's and Bats'. */
const TEST_EXTENSIONS = new Set(["t", "bats"]);

/** Match a folder whose code is all tests, benchmarks or their support. */
const TEST_FOLDERS = [
  /^_*(?:[Tt]ests?|[Ss]pecs?)_*$/, // test/, Tests/, __tests__/, spec/
  /^(?:e2e|cypress|playwright)$/,
  /[.\-_](?:[Tt]ests?|e2e)$/, // Shop.Tests/, frontend-tests/, integration_test/
  /[a-z0-9]Tests?$/, // uiTests/, androidTest/
  /^test[-_]?(?:utils?|helpers?|support|data|fixtures|resources|inputs|apps)$/i, // test-utils/, testdata/, testFixtures/
  /^bench(?:es|marks)?$/, // Not benchmark/: that's often a product's own feature.
];

/** Match a test file's name without its extension. */
const TEST_NAMES = [
  /[.\-_](?:tests?|testing|e2e|cy|uitest|unittest)$/, // cart.test, cart_test, cart-testing
  /[._]specs?$/, // cart.spec, cart_spec. Not field-spec or JobSpec: those usually describe something.
  /[a-z0-9](?:Tests?|IT)$/, // CartTests, CartIT
  /^[A-Z]\w*[a-z0-9]Testing$/, // CartTesting, a component only tests use
  /^tests?$/, // tests.rs, test.zig
  /^test[_-]/, // test_cart
  /(?:^|[.\-_])test[-_]?(?:utils?|helpers?)$/, // testutil, cart_test_helper
  /^conftest$/,
  /\.bench$|_bench(?:marks?)?$/, // cart.bench, cart_benchmark
];

/** Match a test file's name in languages where the word means nothing else. */
const TEST_NAMES_BY_EXTENSION: Readonly<Record<string, RegExp>> = {
  scala: /(?:Spec|Suite)$/,
  groovy: /Spec$/,
  hs: /Spec$/,
  erl: /_SUITE$/,
};

/** Sorts a file into test code, other code, or neither, by its path alone. */
export function kindOfFile(pathInRepo: string): "test" | "source" | undefined {
  const folders = pathInRepo.split("/");
  const file = folders.pop() ?? "";
  const dot = file.lastIndexOf(".");
  if (dot < 0) { return undefined; }
  const name = file.slice(0, dot);
  const extension = file.slice(dot + 1).toLowerCase();
  if (TEST_EXTENSIONS.has(extension)) { return "test"; }
  if (!CODE_EXTENSIONS.has(extension)) { return undefined; }
  const isTest = TEST_NAMES.some(p => p.test(name))
    || TEST_NAMES_BY_EXTENSION[extension]?.test(name)
    || folders.some(folder => TEST_FOLDERS.some(p => p.test(folder)))
    // Git's and Perl's folder of test scripts.
    || folders[0] === "t";
  return isTest ? "test" : "source";
}

import * as assert from "assert";
import { kindOfFile } from "../../stonks/testFiles";

suite("kindOfFile", () => {
  const check = (kind: "test" | "source" | undefined, paths: string[]) =>
    assert.deepStrictEqual(paths.filter(p => kindOfFile(p) !== kind), [], `expected ${kind ?? "neither"}`);

  test("tests, by file name", () => {
    check("test", [
      "src/cart.test.ts", "cart.svelte.spec.ts", "ui/cart.uitest.mjs", "cart.cy.js", "pkg/cart_test.go", "test_cart.py", "conftest.py",
      "app/CartTests.cs", "app/CartTest.java", "app/CartIT.java", "models/cart_spec.rb", "src/table/row-testing.ts", "src/parse.bench.ts", "src/CounterTesting.svelte",
    ]);
  });

  test("tests, by folder", () => {
    check("test", [
      "test/helpers/repo.ts", "src/__tests__/cart.js", "e2e/pages/login.ts", "Tests/Shop.UnitTests/Base.cs", "Shop.Tests/Base.cs",
      "frontend-tests/setup.ts", "scripts/uiTests/harness.mjs", "src/lib/test-utils/scroll.js",
    ]);
  });

  test("tests, in other languages' conventions", () => {
    check("test", [
      "src/parser/tests.rs", "benches/copy.rs", "lib/std/hash/test.zig", "pkg/api/testdata/pod.go", "absl/strings/cord_benchmark.cc",
      "util/testutil.cc", "base/files_unittest.cc", "actor/ActorSpec.scala", "core/ParserSuite.scala", "src/CartSpec.groovy",
      "Text/ParserSpec.hs", "lib/kernel/file_SUITE.erl", "app/src/androidTest/Login.kt", "core/src/testFixtures/Orders.java",
      "integration_test/login.dart", "t/app.t", "t/t0001-init.sh", "install.bats",
    ]);
  });

  test("source that only sounds like a test", () => {
    check("source", [
      "src/latest.ts", "src/contest.ts", "src/SpecificReason.cs", "src/JobSpec.ts", "src/field-spec.ts", "src/inspect/main.ts",
      "src/testing/testService.ts", "src/extHostTesting.ts", "src/TestEmailRequest.cs", "latest/cart.ts",
      "http/ConnectionSpec.kt", "src/benchmark/panel.ts", "src/redis-benchmark.c", "src/testing/mod.rs", "lib/t/cart.js", "src/test.config.ts",
    ]);
  });

  test("neither: docs, data, translations, snapshots, migrations", () => {
    check(undefined, ["README.md", "i18n/en.json", "test/__snapshots__/cart.snap", "test/fixtures/order.json", "drizzle/0049_code_tests.sql", "Makefile"]);
  });
});

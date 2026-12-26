import assert from "node:assert/strict";
import test from "node:test";
import {
  parseTargetList,
  selectPrebuiltTargets,
} from "./deploy/release/build-hosted-artifacts.mjs";

test("parseTargetList accepts csv, json array, and json object", () => {
  assert.deepEqual(parseTargetList("web, backend-auth , web"), [
    "web",
    "backend-auth",
  ]);
  assert.deepEqual(
    parseTargetList('{"web":"h1","backend-functions-serverless":"h2"}'),
    ["web", "backend-functions-serverless"],
  );
  assert.deepEqual(parseTargetList('["edge","backend-migrations"]'), [
    "edge",
    "backend-migrations",
  ]);
  assert.deepEqual(parseTargetList(""), []);
});

test("parseTargetList rejects unknown targets", () => {
  assert.throws(
    () => parseTargetList("web,not-a-target"),
    /Unknown release target/,
  );
});

test("selectPrebuiltTargets picks only heavy buildable hosted targets", () => {
  assert.deepEqual(
    selectPrebuiltTargets([
      "web",
      "edge",
      "backend-migrations",
      "backend-auth",
      "backend-functions-always-on",
      "backend-functions-serverless",
    ]),
    ["web", "backend-functions-always-on", "backend-functions-serverless"],
  );
  assert.deepEqual(selectPrebuiltTargets(["edge", "backend-auth"]), []);
});

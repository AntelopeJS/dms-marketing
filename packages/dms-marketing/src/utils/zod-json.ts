import type { HTTPBody } from "@antelopejs/interface-api";
import type { z } from "zod";
import { isJsonValue } from "./guards";

/**
 * zod's issues as the JSON value `JSON.stringify` writes for them, so a body
 * holding it serializes byte for byte as one holding the issues.
 */
export function zodIssuesJson(issues: readonly z.core.$ZodIssue[]): HTTPBody {
  const json: unknown = JSON.parse(JSON.stringify(issues));
  if (!isJsonValue(json))
    throw new TypeError("zod issues did not serialize to JSON");
  return json;
}

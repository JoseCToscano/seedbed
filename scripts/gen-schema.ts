// Writes schema/seedbed.schema.json from the zod schema, for editor autocompletion (yaml-language-server).
import { writeFileSync } from "node:fs";
import { scenarioJsonSchema } from "../src/scenario.js";
writeFileSync("schema/seedbed.schema.json", JSON.stringify(scenarioJsonSchema(), null, 2) + "\n");

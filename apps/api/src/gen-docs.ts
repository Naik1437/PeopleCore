// Generates docs/openapi.json and postman/PeopleCore.postman_collection.json from the single API registry.
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildOpenApi, buildPostman } from "./apiSpec.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
mkdirSync(`${root}docs`, { recursive: true });
mkdirSync(`${root}postman`, { recursive: true });
writeFileSync(`${root}docs/openapi.json`, JSON.stringify(buildOpenApi(), null, 2) + "\n");
writeFileSync(`${root}postman/PeopleCore.postman_collection.json`, JSON.stringify(buildPostman(), null, 2) + "\n");
console.log("wrote docs/openapi.json and postman/PeopleCore.postman_collection.json");

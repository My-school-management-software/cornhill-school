import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const productionIdentifier = "ug.co.cornhill.school";
const validationIdentifier = `${productionIdentifier}.validation`;
const productName = "CHS-SOFTWARE-001";

export async function configureValidationIdentity(configPath) {
  const config = JSON.parse(await readFile(configPath, "utf8"));
  if (config.productName !== productName ||
      ![productionIdentifier, validationIdentifier].includes(config.identifier)) {
    throw new Error("Tauri app name or production identity did not match the validation profile.");
  }
  config.identifier = validationIdentifier;
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  return validationIdentifier;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await configureValidationIdentity(resolve("src-tauri", "tauri.conf.json"));
  console.log(`Configured isolated validation identity ${validationIdentifier}.`);
}

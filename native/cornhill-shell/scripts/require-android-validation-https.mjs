import { readFile, writeFile } from "node:fs/promises";

const project = new URL("../src-tauri/gen/android/app/", import.meta.url);
const profile = JSON.parse(await readFile(new URL("../src-tauri/tauri.validation.conf.json", import.meta.url), "utf8"));
if (process.env.CORNHILL_SYNTHETIC_AUTHORITY !== "REVIEWED_SYNTHETIC_ONLY" ||
    profile.identifier !== "ug.co.cornhill.school.validation" ||
    new URL(profile.app.windows[0].url).protocol !== "https:") {
  throw new Error("The synthetic Android validation profile is required.");
}
const file = new URL("src/main/AndroidManifest.xml", project);
const manifest = await readFile(file, "utf8");
const previous = 'android:usesCleartextTraffic="${usesCleartextTraffic}"';
const hardened = 'android:usesCleartextTraffic="false"';
const attributes = manifest.match(/\bandroid:usesCleartextTraffic="[^"]*"/g);
if (attributes?.length !== 1 || ![previous, hardened].includes(attributes[0])) {
  throw new Error("Review the generated Android application's cleartext setting.");
}
if (attributes[0] === previous) await writeFile(file, manifest.replace(previous, hardened));

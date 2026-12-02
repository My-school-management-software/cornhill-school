export function createSecureCredentialStore(platformAdapter) {
  if (!platformAdapter || typeof platformAdapter.set !== "function" ||
      typeof platformAdapter.get !== "function" || typeof platformAdapter.delete !== "function") {
    throw new Error("An operating-system credential adapter is required.");
  }
  return Object.freeze({
    async save(key, value) {
      if (!key || typeof value !== "string" || value.length === 0) throw new Error("Credential key and value are required.");
      await platformAdapter.set(key, value);
    },
    async load(key) {
      if (!key) throw new Error("Credential key is required.");
      return platformAdapter.get(key);
    },
    async remove(key) {
      if (!key) throw new Error("Credential key is required.");
      await platformAdapter.delete(key);
    }
  });
}

export function createMemoryCredentialAdapter() {
  const values = new Map();
  return {
    async set(key, value) { values.set(key, value); },
    async get(key) { return values.get(key) ?? null; },
    async delete(key) { values.delete(key); }
  };
}
